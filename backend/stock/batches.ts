import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { normalizeText } from "@/shared/normalize";
import type { SessionUser } from "@/shared/roles";
import { batchInput, batchUpdateSchema } from "@/shared/stock";
import { refreshBalancesForBatch } from "./denormalize";

/**
 * Batches are optional and belong to one product. Batch codes are unique
 * per product (case-insensitive) via batchCodes/{productId}__{code}.
 */

function keyRef(productId: string, code: string) {
  return adminDb().collection("batchCodes").doc(`${productId}__${encodeURIComponent(normalizeText(code))}`);
}

function invalid(error: { issues: Array<{ message: string }> }) {
  return new ApiError(400, "validation-error", error.issues[0]?.message ?? "Invalid input.");
}

export async function createBatch(productId: string, raw: unknown, actor: SessionUser): Promise<{ id: string }> {
  const parsed = batchInput.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const input = parsed.data;
  const db = adminDb();
  const ref = db.collection("batches").doc();
  const key = keyRef(productId, input.batchCode);

  await db.runTransaction(async (tx) => {
    const [product, existing] = await tx.getAll(db.collection("products").doc(productId), key);
    if (!product!.exists) throw new ApiError(404, "not-found", "This product no longer exists.");
    if (existing!.exists) throw new ApiError(409, "duplicate", `Batch "${input.batchCode}" already exists for this product.`);
    tx.create(ref, {
      productId,
      ...input,
      batchCodeNorm: normalizeText(input.batchCode),
      status: "active",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid,
      updatedBy: actor.uid,
    });
    tx.create(key, { batchId: ref.id });
    await writeAuditLog(
      { action: "batches.create", actorId: actor.uid, actorName: actor.displayName, targetType: "batches", targetId: ref.id, meta: { productId, batchCode: input.batchCode } },
      tx,
    );
  });
  return { id: ref.id };
}

export async function updateBatch(
  productId: string,
  batchId: string,
  raw: unknown,
  actor: SessionUser,
): Promise<{ id: string; changed: string[] }> {
  const parsed = batchUpdateSchema.safeParse(raw);
  if (!parsed.success) throw invalid(parsed.error);
  const patch = parsed.data;
  const db = adminDb();
  const ref = db.collection("batches").doc(batchId);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get("productId") !== productId) throw new ApiError(404, "not-found", "Batch not found.");
    const cur = snap.data()!;
    const changes: Record<string, { from: string; to: string }> = {};
    for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== cur[k]) changes[k] = { from: cur[k] ?? "", to: v };
    if (Object.keys(changes).length === 0) return { id: batchId, changed: [] };

    const codeChange = changes.batchCode && normalizeText(changes.batchCode.to) !== cur.batchCodeNorm;
    if (codeChange) {
      const taken = await tx.get(keyRef(productId, changes.batchCode!.to));
      if (taken.exists) throw new ApiError(409, "duplicate", `Batch "${changes.batchCode!.to}" already exists for this product.`);
    }
    tx.update(ref, {
      ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to])),
      ...(changes.batchCode ? { batchCodeNorm: normalizeText(changes.batchCode.to) } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    });
    if (codeChange) {
      tx.delete(keyRef(productId, cur.batchCode));
      tx.create(keyRef(productId, changes.batchCode!.to), { batchId });
    }
    const statusOnly = Object.keys(changes).length === 1 && changes.status;
    await writeAuditLog(
      {
        action: statusOnly ? `batches.${changes.status!.to === "active" ? "reactivate" : "deactivate"}` : "batches.update",
        actorId: actor.uid,
        actorName: actor.displayName,
        targetType: "batches",
        targetId: batchId,
        changes,
      },
      tx,
    );
    return { id: batchId, changed: Object.keys(changes) };
  });

  if (result.changed.includes("batchCode")) await refreshBalancesForBatch(batchId, String(patch.batchCode));
  return result;
}
