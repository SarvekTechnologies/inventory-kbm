import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import type { SessionUser } from "@/shared/roles";
import { adjustmentInput, transferInput } from "@/shared/stock-ops";
import { prepareStockChanges } from "./engine";

/** Godown transfers and stock adjustments — admin-only, one transaction each. */

function invalid(error: { issues: Array<{ path: PropertyKey[]; message: string }> }) {
  const i = error.issues[0];
  return new ApiError(400, "validation-error", i ? (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message) : "Invalid input.");
}

/**
 * Moves stock between godowns: TRANSFER_OUT from the source and TRANSFER_IN
 * to the destination for the same product, batch and quantity, atomically.
 * The source is validated (no negative stock); total stock is unchanged.
 */
export async function createTransfer(
  raw: unknown,
  actor: SessionUser,
): Promise<{ transferId: string; primaryMilli: number; movementIds: string[] }> {
  const parsed = transferInput.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const t = parsed.data;
  const db = adminDb();
  const ref = db.collection("transfers").doc();

  return db.runTransaction(async (tx) => {
    const common = {
      productId: t.productId,
      batchId: t.batchId,
      quantity: { entered: { qty: t.qty, unit: t.unit } },
      refType: "transfer",
      refId: ref.id,
      remarks: t.remarks,
    };
    const prepared = await prepareStockChanges(
      tx,
      [
        { ...common, godownId: t.fromGodownId, direction: -1, type: "TRANSFER_OUT", refLineIndex: 0 },
        { ...common, godownId: t.toGodownId, direction: 1, type: "TRANSFER_IN", refLineIndex: 1 },
      ],
      actor,
    );
    const movementIds = prepared.commit();
    const primaryMilli = prepared.deltas[1]!;
    tx.create(ref, {
      ...t,
      entered: { qty: t.qty, unit: t.unit },
      primaryMilli,
      movementOutId: movementIds[0],
      movementInId: movementIds[1],
      performedBy: actor.uid,
      performedByName: actor.displayName,
      createdAt: FieldValue.serverTimestamp(),
    });
    await writeAuditLog(
      {
        action: "stock.transfer",
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: "products",
        targetId: t.productId,
        meta: { transferId: ref.id, from: t.fromGodownId, to: t.toGodownId, batchId: t.batchId, qty: t.qty, unit: t.unit, primaryMilli },
      },
      tx,
    );
    return { transferId: ref.id, primaryMilli, movementIds };
  });
}

/** Manual correction of a balance (damage, count difference, …). Reason required. */
export async function createAdjustment(
  raw: unknown,
  actor: SessionUser,
): Promise<{ adjustmentId: string; primaryMilli: number; movementId: string }> {
  const parsed = adjustmentInput.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const a = parsed.data;
  const db = adminDb();
  const ref = db.collection("adjustments").doc();

  return db.runTransaction(async (tx) => {
    const prepared = await prepareStockChanges(
      tx,
      [
        {
          productId: a.productId,
          godownId: a.godownId,
          batchId: a.batchId,
          direction: a.direction === "increase" ? 1 : -1,
          type: "ADJUSTMENT",
          quantity: { entered: { qty: a.qty, unit: a.unit } },
          refType: "adjustment",
          refId: ref.id,
          remarks: a.reason,
        },
      ],
      actor,
    );
    const [movementId] = prepared.commit();
    const primaryMilli = prepared.deltas[0]!;
    tx.create(ref, {
      ...a,
      entered: { qty: a.qty, unit: a.unit },
      primaryMilli,
      movementId,
      performedBy: actor.uid,
      performedByName: actor.displayName,
      createdAt: FieldValue.serverTimestamp(),
    });
    await writeAuditLog(
      {
        action: "stock.adjust",
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: "products",
        targetId: a.productId,
        meta: { adjustmentId: ref.id, godownId: a.godownId, batchId: a.batchId, direction: a.direction, qty: a.qty, unit: a.unit, reason: a.reason },
      },
      tx,
    );
    return { adjustmentId: ref.id, primaryMilli, movementId: movementId! };
  });
}
