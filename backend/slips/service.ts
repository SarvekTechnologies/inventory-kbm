import "server-only";
import {
  FieldValue,
  type DocumentReference,
  type DocumentSnapshot,
  type Transaction,
} from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { prepareStockChanges } from "@/backend/stock/engine";
import { ConversionError, convertEntry } from "@/shared/conversion";
import type { SessionUser } from "@/shared/roles";
import {
  formatSlipNumber,
  rejectInput,
  reverseInput,
  slipSaveInput,
  type SlipLine,
  type SlipLineInput,
  type SlipStatus,
} from "@/shared/slips";
import { businessDateKey } from "@/shared/stock";
import type { UnitConfig } from "@/shared/units";

/**
 * Loading-slip lifecycle. Only `finalizeSlip` and `reverseSlip` change
 * stock, through the stock engine, inside a transaction that first checks
 * the slip's status — so a slip can never be deducted twice.
 */

const slips = () => adminDb().collection("loadingSlips");

function invalid(
  message: string,
  code = "validation-error",
  details?: unknown,
) {
  return new ApiError(400, code, message, details);
}

function parseIssue(error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}) {
  const i = error.issues[0];
  return invalid(
    i
      ? i.path.length
        ? `${i.path.join(".")}: ${i.message}`
        : i.message
      : "Invalid input.",
  );
}

// ── Line resolution (validation + snapshots), shared by all writes ───────

export interface LineProblem {
  index: number;
  message: string;
}

/**
 * Reads products/godowns/batches for the lines and builds stored lines with
 * name/units snapshots. Collects a problem per bad line instead of failing
 * on the first, so the UI can mark every one.
 */
async function resolveLines(
  tx: Transaction,
  lines: SlipLineInput[],
): Promise<{ lines: SlipLine[]; problems: LineProblem[] }> {
  if (lines.length === 0) return { lines: [], problems: [] };
  const db = adminDb();
  const refs = new Map<string, DocumentReference>();
  for (const l of lines) {
    refs.set(
      `products/${l.productId}`,
      db.collection("products").doc(l.productId),
    );
    refs.set(`godowns/${l.godownId}`, db.collection("godowns").doc(l.godownId));
    if (l.batchId)
      refs.set(`batches/${l.batchId}`, db.collection("batches").doc(l.batchId));
  }
  const snaps = new Map<string, DocumentSnapshot>();
  for (const s of await tx.getAll(...refs.values())) snaps.set(s.ref.path, s);

  const out: SlipLine[] = [];
  const problems: LineProblem[] = [];
  lines.forEach((l, index) => {
    const product = snaps.get(`products/${l.productId}`)!;
    const godown = snaps.get(`godowns/${l.godownId}`)!;
    const batch = l.batchId ? snaps.get(`batches/${l.batchId}`)! : null;
    const fail = (message: string) => problems.push({ index, message });
    if (!product.exists || product.get("status") !== "active")
      return fail("This product is not available.");
    if (!godown.exists || godown.get("status") !== "active")
      return fail("This godown is not available.");
    if (
      batch &&
      (!batch.exists ||
        batch.get("productId") !== l.productId ||
        batch.get("status") !== "active")
    ) {
      return fail("This batch is not available for the product.");
    }
    const units = product.get("units") as UnitConfig;
    try {
      const c = convertEntry(
        { qty: l.qty, unit: l.unit },
        units,
        Number(product.get("unitsVersion") ?? 1),
      );
      out.push({
        productId: l.productId,
        productName: String(product.get("name")),
        tileCode: String(product.get("tileCode")),
        companyName: String(product.get("companyName")),
        sizeLabel: String(product.get("sizeLabel")),
        godownId: l.godownId,
        godownName: String(godown.get("name")),
        batchId: l.batchId,
        batchCode: batch ? String(batch.get("batchCode")) : null,
        entered: c.entered,
        unitsSnapshot: c.snapshot,
        qtyMilli: c.primaryMilli,
        primaryUnit: units.primary,
      });
    } catch (error) {
      fail(
        error instanceof ConversionError ? error.message : "Invalid quantity.",
      );
    }
  });
  return { lines: out, problems };
}

function throwIfProblems(problems: LineProblem[]) {
  if (problems.length) {
    throw invalid(
      problems.length === 1
        ? `Line ${problems[0]!.index + 1}: ${problems[0]!.message}`
        : `${problems.length} lines need attention.`,
      "invalid-lines",
      problems,
    );
  }
}

function linesFromStored(lines: SlipLine[]): SlipLineInput[] {
  return lines.map((l) => ({
    productId: l.productId,
    godownId: l.godownId,
    batchId: l.batchId,
    qty: l.entered.qty,
    unit: l.entered.unit,
  }));
}

async function loadOwned(tx: Transaction, id: string, actor: SessionUser) {
  const snap = await tx.get(slips().doc(id));
  // Staff must not learn whether another person's slip exists.
  if (
    !snap.exists ||
    (actor.role !== "admin" && snap.get("staffId") !== actor.uid)
  ) {
    throw new ApiError(404, "not-found", "Slip not found.");
  }
  return snap;
}

function wrongStatus(status: SlipStatus, action: string): ApiError {
  return new ApiError(
    409,
    "wrong-status",
    `This slip is ${status} and can't be ${action}.`,
  );
}

const audit = (
  action: string,
  actor: SessionUser,
  slipId: string,
  tx: Transaction,
  meta?: Record<string, string | number | boolean | null>,
) =>
  writeAuditLog(
    {
      action,
      actorId: actor.uid,
      actorName: actor.displayName,
      targetType: "loadingSlips",
      targetId: slipId,
      meta,
    },
    tx,
  );

// ── Create / edit / submit / cancel (staff) ──────────────────────────────

export async function createSlip(
  raw: unknown,
  actor: SessionUser,
): Promise<{ id: string; slipNumber: string; status: SlipStatus }> {
  const parsed = slipSaveInput.safeParse(raw);
  if (!parsed.success) throw parseIssue(parsed.error);
  const { lines: lineInput, submit, ...fields } = parsed.data;
  if (submit && lineInput.length === 0)
    throw invalid("Add at least one product before submitting.");

  const db = adminDb();
  const ref = slips().doc();
  const dateKey = businessDateKey();
  const counterRef = db
    .collection("counters")
    .doc(`slips_${dateKey.replace(/-/g, "")}`);

  return db.runTransaction(async (tx) => {
    const counter = await tx.get(counterRef);
    const { lines, problems } = await resolveLines(tx, lineInput);
    throwIfProblems(problems);
    const n = Number(counter.get("next") ?? 0) + 1;
    const slipNumber = formatSlipNumber(dateKey, n);
    const status: SlipStatus = submit ? "submitted" : "draft";

    tx.set(
      counterRef,
      { next: n, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    tx.create(ref, {
      slipNumber,
      status,
      staffId: actor.uid,
      staffName: actor.displayName,
      ...fields,
      lines,
      godownIds: [...new Set(lines.map((l) => l.godownId))].sort(),
      lineCount: lines.length,
      dateKey,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      submittedAt: submit ? FieldValue.serverTimestamp() : null,
    });
    await audit(submit ? "slips.submit" : "slips.create", actor, ref.id, tx, {
      slipNumber,
      lines: lines.length,
    });
    return { id: ref.id, slipNumber, status };
  });
}

/**
 * Owner edits a draft (optionally submitting it). An admin may correct a
 * SUBMITTED slip before finalizing it (audited as a correction).
 */
export async function updateSlip(
  id: string,
  raw: unknown,
  actor: SessionUser,
): Promise<{ id: string; status: SlipStatus }> {
  const parsed = slipSaveInput.safeParse(raw);
  if (!parsed.success) throw parseIssue(parsed.error);
  const { lines: lineInput, submit, ...fields } = parsed.data;

  return adminDb().runTransaction(async (tx) => {
    const snap = await loadOwned(tx, id, actor);
    const status = snap.get("status") as SlipStatus;
    const isOwnerDraft =
      status === "draft" && snap.get("staffId") === actor.uid;
    const isAdminCorrection = status === "submitted" && actor.role === "admin";
    if (!isOwnerDraft && !isAdminCorrection)
      throw wrongStatus(status, "edited");
    if (isAdminCorrection && lineInput.length === 0)
      throw invalid(
        "A submitted slip needs at least one line. Reject it instead.",
      );
    if (submit && lineInput.length === 0)
      throw invalid("Add at least one product before submitting.");

    const { lines, problems } = await resolveLines(tx, lineInput);
    throwIfProblems(problems);
    const nextStatus: SlipStatus =
      isOwnerDraft && submit ? "submitted" : status;
    tx.update(snap.ref, {
      ...fields,
      lines,
      godownIds: [...new Set(lines.map((l) => l.godownId))].sort(),
      lineCount: lines.length,
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
      ...(nextStatus === "submitted" && status === "draft"
        ? { submittedAt: FieldValue.serverTimestamp() }
        : {}),
      ...(isAdminCorrection
        ? {
            correctedBy: actor.uid,
            correctedByName: actor.displayName,
            correctedAt: FieldValue.serverTimestamp(),
          }
        : {}),
    });
    await audit(
      isAdminCorrection
        ? "slips.correct"
        : nextStatus === "submitted"
          ? "slips.submit"
          : "slips.update",
      actor,
      id,
      tx,
      {
        lines: lines.length,
      },
    );
    return { id, status: nextStatus };
  });
}

export async function submitSlip(
  id: string,
  actor: SessionUser,
): Promise<{ id: string; status: SlipStatus }> {
  return adminDb().runTransaction(async (tx) => {
    const snap = await loadOwned(tx, id, actor);
    const status = snap.get("status") as SlipStatus;
    if (status !== "draft" || snap.get("staffId") !== actor.uid)
      throw wrongStatus(status, "submitted");
    const stored = (snap.get("lines") as SlipLine[]) ?? [];
    if (stored.length === 0)
      throw invalid("Add at least one product before submitting.");
    // Re-validate with current products/units; snapshots taken now.
    const { lines, problems } = await resolveLines(tx, linesFromStored(stored));
    throwIfProblems(problems);
    tx.update(snap.ref, {
      lines,
      status: "submitted",
      submittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await audit("slips.submit", actor, id, tx);
    return { id, status: "submitted" as const };
  });
}

export async function cancelSlip(
  id: string,
  actor: SessionUser,
): Promise<{ id: string; status: SlipStatus }> {
  return adminDb().runTransaction(async (tx) => {
    const snap = await loadOwned(tx, id, actor);
    const status = snap.get("status") as SlipStatus;
    if (
      snap.get("staffId") !== actor.uid ||
      (status !== "draft" && status !== "submitted")
    )
      throw wrongStatus(status, "cancelled");
    tx.update(snap.ref, {
      status: "cancelled",
      cancelledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await audit("slips.cancel", actor, id, tx);
    return { id, status: "cancelled" as const };
  });
}

/** Copy a slip's lines into a new draft (e.g. to fix a rejected slip). */
export async function duplicateSlip(
  id: string,
  actor: SessionUser,
): Promise<{ id: string; slipNumber: string; dropped: LineProblem[] }> {
  const source = await slips().doc(id).get();
  if (!source.exists || source.get("staffId") !== actor.uid)
    throw new ApiError(404, "not-found", "Slip not found.");
  const lines = linesFromStored((source.get("lines") as SlipLine[]) ?? []);
  // Keep only lines that are still valid.
  const valid = await adminDb().runTransaction(async (tx) =>
    resolveLines(tx, lines),
  );
  const keep = lines.filter(
    (_, i) => !valid.problems.some((p) => p.index === i),
  );
  const created = await createSlip(
    {
      customerName: source.get("customerName") ?? "",
      vehicleNumber: source.get("vehicleNumber") ?? "",
      remarks: source.get("remarks") ?? "",
      lines: keep,
    },
    actor,
  );
  return {
    id: created.id,
    slipNumber: created.slipNumber,
    dropped: valid.problems,
  };
}

// ── Admin review ─────────────────────────────────────────────────────────

export async function rejectSlip(
  id: string,
  raw: unknown,
  actor: SessionUser,
): Promise<{ id: string; status: SlipStatus }> {
  const parsed = rejectInput.safeParse(raw);
  if (!parsed.success) throw parseIssue(parsed.error);
  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(slips().doc(id));
    if (!snap.exists) throw new ApiError(404, "not-found", "Slip not found.");
    const status = snap.get("status") as SlipStatus;
    if (status !== "submitted") throw wrongStatus(status, "rejected");
    tx.update(snap.ref, {
      status: "rejected",
      rejectionReason: parsed.data.reason,
      rejectedAt: FieldValue.serverTimestamp(),
      rejectedBy: actor.uid,
      rejectedByName: actor.displayName,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await audit("slips.reject", actor, id, tx, { reason: parsed.data.reason });
    return { id, status: "rejected" as const };
  });
}

/**
 * Finalize = the ONLY place a loading slip deducts stock.
 * 1 verified admin (route guard) → 2 status must be "submitted" inside the
 * transaction (prevents duplicate finalization) → 3 stock engine validates
 * availability for every line (all-or-nothing, 409 lists short lines) and
 * unit snapshots → 4 deduct + movement records → 5 slip finalized with
 * finalizedBy/At → 6 audit. Any failure aborts everything.
 */
export async function finalizeSlip(
  id: string,
  actor: SessionUser,
): Promise<{ id: string; status: SlipStatus; movementIds: string[] }> {
  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(slips().doc(id));
    if (!snap.exists) throw new ApiError(404, "not-found", "Slip not found.");
    const status = snap.get("status") as SlipStatus;
    if (status === "finalized")
      throw new ApiError(
        409,
        "already-finalized",
        "This slip has already been finalized.",
      );
    if (status !== "submitted") throw wrongStatus(status, "finalized");
    const lines = (snap.get("lines") as SlipLine[]) ?? [];
    if (lines.length === 0) throw invalid("This slip has no lines.");

    const prepared = await prepareStockChanges(
      tx,
      lines.map((l, i) => ({
        productId: l.productId,
        godownId: l.godownId,
        batchId: l.batchId,
        direction: -1 as const,
        type: "SLIP_DEDUCTION" as const,
        quantity: {
          entered: l.entered,
          primaryMilli: l.qtyMilli,
          snapshot: l.unitsSnapshot,
        },
        refType: "loadingSlip",
        refId: id,
        refLineIndex: i,
        remarks: `Slip ${snap.get("slipNumber")}`,
      })),
      actor,
    );
    const movementIds = prepared.commit();
    tx.update(snap.ref, {
      status: "finalized",
      finalizedAt: FieldValue.serverTimestamp(),
      finalizedBy: actor.uid,
      finalizedByName: actor.displayName,
      finalizedDateKey: businessDateKey(),
      movementIds,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const today = businessDateKey();
    tx.set(
      adminDb().collection("dailyStats").doc(today),
      { dateKey: today, finalizedSlips: FieldValue.increment(1) },
      { merge: true },
    );
    await audit("slips.finalize", actor, id, tx, {
      slipNumber: String(snap.get("slipNumber")),
      lines: lines.length,
    });
    return { id, status: "finalized" as const, movementIds };
  });
}

/**
 * Correction of a FINALIZED slip: adds the deducted stock back with REVERSAL
 * movements. The slip itself stays immutable apart from reversal fields;
 * the staff member then submits a corrected slip.
 */
export async function reverseSlip(
  id: string,
  raw: unknown,
  actor: SessionUser,
): Promise<{ id: string; movementIds: string[] }> {
  const parsed = reverseInput.safeParse(raw);
  if (!parsed.success) throw parseIssue(parsed.error);
  return adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(slips().doc(id));
    if (!snap.exists) throw new ApiError(404, "not-found", "Slip not found.");
    if (snap.get("status") !== "finalized")
      throw wrongStatus(snap.get("status"), "reversed");
    if (snap.get("reversedAt"))
      throw new ApiError(
        409,
        "already-reversed",
        "This slip has already been reversed.",
      );
    const lines = (snap.get("lines") as SlipLine[]) ?? [];

    const prepared = await prepareStockChanges(
      tx,
      lines.map((l, i) => ({
        productId: l.productId,
        godownId: l.godownId,
        batchId: l.batchId,
        direction: 1 as const,
        type: "REVERSAL" as const,
        quantity: {
          entered: l.entered,
          primaryMilli: l.qtyMilli,
          snapshot: l.unitsSnapshot,
        },
        refType: "loadingSlip",
        refId: id,
        refLineIndex: i,
        remarks: `Reversal of slip ${snap.get("slipNumber")}: ${parsed.data.reason}`,
        allowInactive: true,
      })),
      actor,
    );
    const movementIds = prepared.commit();
    tx.update(snap.ref, {
      reversedAt: FieldValue.serverTimestamp(),
      reversedBy: actor.uid,
      reversedByName: actor.displayName,
      reversalReason: parsed.data.reason,
      reversalMovementIds: movementIds,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const today = businessDateKey();
    tx.set(
      adminDb().collection("dailyStats").doc(today),
      { dateKey: today, reversedSlips: FieldValue.increment(1) },
      { merge: true },
    );
    await audit("slips.reverse", actor, id, tx, { reason: parsed.data.reason });
    return { id, movementIds };
  });
}
