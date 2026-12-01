"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { markSynced } from "@/frontend/lib/sync-status";
import { toProduct } from "@/frontend/queries/products";
import {
  INVENTORY_PAGE_SIZE,
  inventoryPlan,
  matchesExtraWords,
  type InventoryFilters,
} from "@/shared/inventory";
import type { Product } from "@/shared/products";
import type { Unit } from "@/shared/units";

/** One row of a godown/batch-filtered inventory list. */
export interface BalanceRow {
  id: string;
  productId: string;
  productName: string;
  tileCode: string;
  companyName: string;
  categoryName: string;
  sizeLabel: string;
  primaryThumbUrl: string | null;
  godownId: string;
  godownName: string;
  batchId: string | null;
  batchCode: string | null;
  qtyMilli: number;
  primaryUnit: Unit;
}

export type InventoryItem =
  | { kind: "product"; key: string; product: Product }
  | { kind: "balance"; key: string; balance: BalanceRow };

export interface InventoryPage {
  items: InventoryItem[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  /** True when the page came from the offline cache, not the server. */
  fromCache: boolean;
}

function toBalanceRow(doc: QueryDocumentSnapshot<DocumentData>): BalanceRow {
  const d = doc.data();
  return {
    id: doc.id,
    productId: d.productId,
    productName: d.productName,
    tileCode: d.tileCode,
    companyName: d.companyName,
    categoryName: d.categoryName,
    sizeLabel: d.sizeLabel,
    primaryThumbUrl: d.primaryThumbUrl ?? null,
    godownId: d.godownId,
    godownName: d.godownName,
    batchId: d.batchId ?? null,
    batchCode: d.batchCode ?? null,
    qtyMilli: d.qtyMilli ?? 0,
    primaryUnit: d.primaryUnit ?? "box",
  };
}

/** Firestore query for one inventory page (exported for tests). */
export function inventoryQuery(
  db: Firestore,
  filters: InventoryFilters,
  cursor: QueryDocumentSnapshot<DocumentData> | null,
) {
  const plan = inventoryPlan(filters);
  const constraints: QueryConstraint[] = [
    ...plan.equals.map(([field, value]) => where(field, "==", value)),
    ...(plan.arrayContains ? [where(plan.arrayContains[0], "array-contains", plan.arrayContains[1])] : []),
    orderBy(plan.orderBy),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(INVENTORY_PAGE_SIZE),
  ];
  return { plan, query: query(collection(db, plan.collection), ...constraints) };
}

/**
 * Cursor-paginated inventory (20 per page, startAfter(lastDoc)). The query
 * key contains the filters, so changing a filter starts a fresh list and
 * responses for old filters are discarded automatically.
 */
export function useInventory(filters: InventoryFilters) {
  return useInfiniteQuery({
    queryKey: ["inventory", filters],
    initialPageParam: null as QueryDocumentSnapshot<DocumentData> | null,
    queryFn: async ({ pageParam }): Promise<InventoryPage> => {
      const fb = getClientFirebase();
      await fb.auth.authStateReady();
      const { plan, query: q } = inventoryQuery(fb.db, filters, pageParam);
      const snap = await getDocs(q);
      markSynced(snap.metadata.fromCache);
      const docs = snap.docs.filter((d) => matchesExtraWords(d.get("searchTokens") as string[], plan.extraWords));
      const items: InventoryItem[] =
        plan.collection === "products"
          ? docs.map((d) => ({ kind: "product", key: d.id, product: toProduct(d) }))
          : docs.map((d) => ({ kind: "balance", key: d.id, balance: toBalanceRow(d) }));
      return {
        items,
        cursor: snap.docs.length === INVENTORY_PAGE_SIZE ? snap.docs[snap.docs.length - 1]! : null,
        fromCache: snap.metadata.fromCache,
      };
    },
    getNextPageParam: (last) => last.cursor,
  });
}
