"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { collection, getDocs, query, where, type Timestamp } from "firebase/firestore";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { markSynced } from "@/frontend/lib/sync-status";
import { productKeys } from "@/frontend/queries/products";
import type { Batch, BatchInput, StockBalance, StockReceiptInput } from "@/shared/stock";

/** Stock & batch reads for one product (Firestore, rules: active members). */

export const stockKeys = {
  balances: (productId: string) => ["stock", "balances", productId] as const,
  batches: (productId: string) => ["stock", "batches", productId] as const,
};

function millis(v: unknown): number | null {
  return v && typeof (v as Timestamp).toMillis === "function" ? (v as Timestamp).toMillis() : null;
}

async function db() {
  const fb = getClientFirebase();
  await fb.auth.authStateReady();
  return fb.db;
}

export function useProductBalances(productId: string) {
  return useQuery({ queryKey: stockKeys.balances(productId), queryFn: () => fetchProductBalances(productId) });
}

/** Balances for one product (exported for useQueries). */
export async function fetchProductBalances(productId: string): Promise<StockBalance[]> {
  // Bounded by godowns × batches for one product.
  const snap = await getDocs(query(collection(await db(), "stockBalances"), where("productId", "==", productId)));
  markSynced(snap.metadata.fromCache);
  return snap.docs
    .map((d) => {
      const x = d.data();
      return {
        id: d.id,
        productId: x.productId,
        godownId: x.godownId,
        godownName: x.godownName,
        batchId: x.batchId ?? null,
        batchKey: x.batchKey,
        batchCode: x.batchCode ?? null,
        qtyMilli: x.qtyMilli ?? 0,
        primaryUnit: x.primaryUnit,
        updatedAt: millis(x.updatedAt),
      } satisfies StockBalance;
    })
    .sort((a, b) => a.godownName.localeCompare(b.godownName) || (a.batchCode ?? "").localeCompare(b.batchCode ?? ""));
}

export function useProductBatches(productId: string) {
  return useQuery({
    queryKey: stockKeys.batches(productId),
    queryFn: async () => {
      const snap = await getDocs(query(collection(await db(), "batches"), where("productId", "==", productId)));
      return snap.docs
        .map((d) => {
          const x = d.data();
          return {
            id: d.id,
            productId: x.productId,
            batchCode: x.batchCode,
            shade: x.shade ?? "",
            notes: x.notes ?? "",
            status: x.status,
            createdAt: millis(x.createdAt),
          } satisfies Batch;
        })
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    },
  });
}

export function useCreateBatch(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BatchInput) => apiFetch<{ id: string }>(`/api/products/${productId}/batches`, { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: stockKeys.batches(productId) }),
  });
}

export function useUpdateBatch(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<BatchInput> & { status?: "active" | "inactive" } }) =>
      apiFetch(`/api/products/${productId}/batches/${id}`, { method: "PATCH", body: patch }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: stockKeys.batches(productId) }),
        qc.invalidateQueries({ queryKey: stockKeys.balances(productId) }),
      ]),
  });
}

export function useCreateStockReceipt(productId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StockReceiptInput) =>
      apiFetch<{ receiptId: string; movementId: string; primaryMilli: number }>("/api/stock/receipts", { body: input }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: stockKeys.balances(productId) }),
        qc.invalidateQueries({ queryKey: productKeys.detail(productId) }),
        qc.invalidateQueries({ queryKey: productKeys.list() }),
      ]),
  });
}
