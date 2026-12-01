import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import type { SessionUser } from "@/shared/roles";
import { stockReceiptInput } from "@/shared/stock";
import { prepareStockChanges } from "./engine";

/**
 * Opening stock / stock added. Creates a stockReceipts document (the
 * reference for the movement), updates the balance via the stock engine,
 * and writes an audit entry — all in one transaction.
 */
export async function createStockReceipt(
  raw: unknown,
  actor: SessionUser,
): Promise<{ receiptId: string; movementId: string; primaryMilli: number }> {
  const parsed = stockReceiptInput.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ApiError(400, "validation-error", issue ? `${issue.path.join(".")}: ${issue.message}` : "Invalid input.");
  }
  const input = parsed.data;
  const db = adminDb();
  const receiptRef = db.collection("stockReceipts").doc();

  return db.runTransaction(async (tx) => {
    const prepared = await prepareStockChanges(
      tx,
      [
        {
          productId: input.productId,
          godownId: input.godownId,
          batchId: input.batchId,
          direction: 1,
          type: input.type,
          quantity: { entered: { qty: input.qty, unit: input.unit } },
          refType: "stockReceipt",
          refId: receiptRef.id,
          remarks: input.remarks,
          requireNewBalance: input.type === "OPENING",
        },
      ],
      actor,
    );
    const [movementId] = prepared.commit();
    const primaryMilli = prepared.deltas[0]!;

    tx.create(receiptRef, {
      ...input,
      primaryMilli,
      movementId,
      createdBy: actor.uid,
      createdByName: actor.displayName,
      createdAt: FieldValue.serverTimestamp(),
    });
    await writeAuditLog(
      {
        action: input.type === "OPENING" ? "stock.opening" : "stock.receive",
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: "products",
        targetId: input.productId,
        meta: {
          receiptId: receiptRef.id,
          godownId: input.godownId,
          batchId: input.batchId,
          qty: input.qty,
          unit: input.unit,
          primaryMilli,
        },
      },
      tx,
    );
    return { receiptId: receiptRef.id, movementId: movementId!, primaryMilli };
  });
}
