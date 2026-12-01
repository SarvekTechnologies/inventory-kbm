import "server-only";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { ApiError } from "@/backend/http/guard";
import { writeAuditLog } from "@/backend/audit/log";
import { refreshProductReferences } from "@/backend/products/service";
import { refreshBalancesForGodown } from "@/backend/stock/denormalize";
import type { SessionUser } from "@/shared/roles";
import { adminDb } from "@/backend/firebase/admin";
import {
  formatSizeLabel,
  normalizeSize,
  normalizeText,
} from "@/shared/normalize";
import {
  MASTER_INPUT,
  masterUpdateSchema,
  type MasterType,
  type RecordStatus,
} from "@/shared/master-data";

/**
 * Server-side master-data writes. Every write is one Firestore transaction
 * containing the record, its uniqueness reservations and an audit entry.
 *
 * Uniqueness: `uniqueKeys/{type}__{field}__{normalisedValue}` documents are
 * created with `tx.create` (fails if present), so two concurrent creates of
 * "Atom" and "ATOM " cannot both succeed. Inactive records keep their keys.
 */

const SINGULAR: Record<MasterType, string> = {
  companies: "company",
  categories: "category",
  sizes: "size",
  godowns: "godown",
};

/** Unique fields per type and how each is normalised. */
const UNIQUE_FIELDS: Record<
  MasterType,
  Array<{ field: string; normalize: (v: string) => string; label: string }>
> = {
  companies: [{ field: "name", normalize: normalizeText, label: "name" }],
  categories: [{ field: "name", normalize: normalizeText, label: "name" }],
  sizes: [{ field: "label", normalize: normalizeSize, label: "size" }],
  godowns: [
    { field: "name", normalize: normalizeText, label: "name" },
    { field: "code", normalize: normalizeText, label: "code" },
  ],
};

type Data = Record<string, string | number>;

/** Canonicalise display values before storing. */
function canonicalise(type: MasterType, data: Data): Data {
  if (type === "sizes" && typeof data.label === "string") {
    return { ...data, label: formatSizeLabel(data.label) };
  }
  return data;
}

function keyRef(
  type: MasterType,
  field: string,
  norm: string,
): DocumentReference {
  return adminDb()
    .collection("uniqueKeys")
    .doc(`${type}__${field}__${encodeURIComponent(norm)}`);
}

function normFields(type: MasterType, data: Data): Data {
  const out: Data = {};
  for (const { field, normalize } of UNIQUE_FIELDS[type]) {
    const value = data[field];
    if (typeof value === "string") out[`${field}Norm`] = normalize(value);
  }
  return out;
}

function duplicateError(
  type: MasterType,
  label: string,
  value: string | number,
) {
  return new ApiError(
    409,
    "duplicate",
    `A ${SINGULAR[type]} with ${label} "${value}" already exists.`,
  );
}

export async function createMasterRecord(
  type: MasterType,
  rawInput: unknown,
  actor: SessionUser,
): Promise<{ id: string }> {
  const parsed = MASTER_INPUT[type].safeParse(rawInput);
  if (!parsed.success) {
    throw new ApiError(
      400,
      "validation-error",
      parsed.error.issues[0]?.message ?? "Invalid input.",
    );
  }
  const data = canonicalise(type, parsed.data as Data);
  const norms = normFields(type, data);
  const db = adminDb();
  const ref = db.collection(type).doc();

  await db.runTransaction(async (tx) => {
    const keys = UNIQUE_FIELDS[type].map((u) => ({
      ...u,
      value: data[u.field]!,
      ref: keyRef(type, u.field, String(norms[`${u.field}Norm`])),
    }));

    // console.log("createMasterRecord transaction", { type, data, norms, keys });
    const existing = await tx.getAll(...keys.map((k) => k.ref));
    existing.forEach((snap, i) => {
      if (snap.exists)
        throw duplicateError(type, keys[i]!.label, keys[i]!.value);
    });
    console.log("existing keys check passed, creating record", {
      type,
      data,
      norms,
      keys,
    });
    console.log("tx.create", { ref: ref.path, data: { ...data, ...norms } });

    tx.create(ref, {
      ...data,
      ...norms,
      status: "active" satisfies RecordStatus,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid,
      updatedBy: actor.uid,
    });
    for (const k of keys)
      tx.create(k.ref, { type, field: k.field, docId: ref.id });

    await writeAuditLog(
      {
        action: `${type}.create`,
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: type,
        targetId: ref.id,
        meta: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v])),
      },
      tx,
    );
  });

  return { id: ref.id };
}

export async function updateMasterRecord(
  type: MasterType,
  id: string,
  rawPatch: unknown,
  actor: SessionUser,
): Promise<{ id: string; changed: string[] }> {
  const parsed = masterUpdateSchema(type).safeParse(rawPatch);
  if (!parsed.success) {
    throw new ApiError(
      400,
      "validation-error",
      parsed.error.issues[0]?.message ?? "Invalid input.",
    );
  }
  const patch = canonicalise(type, parsed.data as Data);
  const db = adminDb();
  const ref = db.collection(type).doc(id);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists)
      throw new ApiError(
        404,
        "not-found",
        `This ${SINGULAR[type]} no longer exists.`,
      );
    const current = snap.data() as Data;

    // Which fields actually change?
    const changes: Record<
      string,
      { from: string | number; to: string | number }
    > = {};
    for (const [field, to] of Object.entries(patch)) {
      if (current[field] !== to)
        changes[field] = { from: current[field] ?? "", to };
    }
    if (Object.keys(changes).length === 0) return { id, changed: [] };

    // Re-reserve unique keys whose normalised value changes.
    const keyMoves: Array<{
      oldRef: DocumentReference;
      newRef: DocumentReference;
      field: string;
    }> = [];
    for (const u of UNIQUE_FIELDS[type]) {
      const next = patch[u.field];
      if (typeof next !== "string") continue;
      const oldNorm = String(current[`${u.field}Norm`] ?? "");
      const newNorm = u.normalize(next);
      if (oldNorm === newNorm) continue;
      const newRef = keyRef(type, u.field, newNorm);
      const taken = await tx.get(newRef);
      if (taken.exists && taken.get("docId") !== id)
        throw duplicateError(type, u.label, next);
      keyMoves.push({
        oldRef: keyRef(type, u.field, oldNorm),
        newRef,
        field: u.field,
      });
    }

    const updated: Data = {};
    for (const [field, { to }] of Object.entries(changes)) updated[field] = to;
    tx.update(ref, {
      ...updated,
      ...normFields(type, updated),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    });
    for (const m of keyMoves) {
      tx.delete(m.oldRef);
      tx.create(m.newRef, { type, field: m.field, docId: id });
    }

    const statusOnly = Object.keys(changes).length === 1 && "status" in changes;
    await writeAuditLog(
      {
        action: statusOnly
          ? `${type}.${changes.status!.to === "active" ? "reactivate" : "deactivate"}`
          : `${type}.update`,
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: type,
        targetId: id,
        changes,
      },
      tx,
    );

    return { id, changed: Object.keys(changes) };
  });

  // Products keep a copy of company/category names and size labels.
  const displayField = type === "sizes" ? "label" : "name";
  if (type !== "godowns" && result.changed.includes(displayField)) {
    await refreshProductReferences(type, id, String(patch[displayField]));
  }
  // Stock balances keep a copy of the godown name.
  if (type === "godowns" && result.changed.includes("name")) {
    await refreshBalancesForGodown(id, String(patch.name));
  }
  return result;
}
