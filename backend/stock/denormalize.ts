import "server-only";
import { FieldValue, type DocumentData } from "firebase-admin/firestore";
import { adminDb } from "@/backend/firebase/admin";
import { normalizeText } from "@/shared/normalize";

/**
 * Stock balances carry copies of product / godown / batch fields so the
 * inventory list (Phase 7) can filter by godown or batch and still search
 * and display product data from one collection. These helpers build those
 * fields and keep them current after renames.
 */

export function balanceProductFields(product: DocumentData) {
  return {
    productName: product.name ?? "",
    tileCode: product.tileCode ?? "",
    tileCodeNorm: product.tileCodeNorm ?? "",
    companyId: product.companyId ?? "",
    companyName: product.companyName ?? "",
    categoryId: product.categoryId ?? "",
    categoryName: product.categoryName ?? "",
    sizeId: product.sizeId ?? "",
    sizeLabel: product.sizeLabel ?? "",
    primaryUnit: product.units?.primary ?? "box",
    primaryThumbUrl: product.primaryThumbUrl ?? null,
    searchTokens: product.searchTokens ?? [],
    productStatus: product.status ?? "active",
  };
}

async function updateWhere(field: string, value: string, data: (doc: DocumentData) => Record<string, unknown>) {
  const db = adminDb();
  const snap = await db.collection("stockBalances").where(field, "==", value).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    for (const doc of snap.docs.slice(i, i + 400)) {
      batch.update(doc.ref, { ...data(doc.data()), denormalizedAt: FieldValue.serverTimestamp() });
    }
    await batch.commit();
  }
  return snap.size;
}

/** Re-copy product fields onto all of the product's balances. */
export async function refreshBalancesForProduct(productId: string): Promise<number> {
  const product = await adminDb().collection("products").doc(productId).get();
  if (!product.exists) return 0;
  const fields = balanceProductFields(product.data()!);
  return updateWhere("productId", productId, () => fields);
}

export async function refreshBalancesForGodown(godownId: string, godownName: string): Promise<number> {
  return updateWhere("godownId", godownId, () => ({ godownName }));
}

export async function refreshBalancesForBatch(batchId: string, batchCode: string): Promise<number> {
  return updateWhere("batchId", batchId, () => ({ batchCode, batchCodeNorm: normalizeText(batchCode) }));
}
