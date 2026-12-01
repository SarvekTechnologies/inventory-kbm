"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Timestamp,
} from "firebase/firestore";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { productKeys } from "@/frontend/queries/products";
import type { StockMovement } from "@/shared/stock";
import { ledgerEqualities, type AdjustmentInput, type LedgerFilters, type TransferInput } from "@/shared/stock-ops";

const PAGE = 25;
type Cursor = QueryDocumentSnapshot<DocumentData> | null;
const millis = (v: unknown) => (v && typeof (v as Timestamp).toMillis === "function" ? (v as Timestamp).toMillis() : null);

export interface MovementRow extends StockMovement {
  productName: string;
  tileCode: string;
  godownName: string;
  batchCode: string | null;
}

function toMovement(d: QueryDocumentSnapshot<DocumentData>): MovementRow {
  const x = d.data();
  return { ...(x as MovementRow), id: d.id, createdAt: millis(x.createdAt), remarks: x.remarks ?? "" };
}

async function db() {
  const fb = getClientFirebase();
  await fb.auth.authStateReady();
  return fb.db;
}

function pagedMovements(constraints: QueryConstraint[]) {
  return async ({ pageParam }: { pageParam: Cursor }) => {
    const snap = await getDocs(
      query(collection(await db(), "stockMovements"), ...constraints, ...(pageParam ? [startAfter(pageParam)] : []), limit(PAGE)),
    );
    return { items: snap.docs.map(toMovement), cursor: snap.docs.length === PAGE ? snap.docs[snap.docs.length - 1]! : null };
  };
}

/** Ledger with filters; date range on dateKey (YYYY-MM-DD, business day). */
export function useLedger(filters: LedgerFilters) {
  return useInfiniteQuery({
    queryKey: ["ledger", filters],
    initialPageParam: null as Cursor,
    queryFn: pagedMovements([
      ...ledgerEqualities(filters).map(([f, v]) => where(f, "==", v)),
      ...(filters.from ? [where("dateKey", ">=", filters.from)] : []),
      ...(filters.to ? [where("dateKey", "<=", filters.to)] : []),
      orderBy("dateKey", "desc"),
      orderBy("createdAt", "desc"),
    ]),
    getNextPageParam: (last) => last.cursor,
  });
}

export function useProductMovements(productId: string) {
  return useInfiniteQuery({
    queryKey: ["ledger", "product", productId],
    initialPageParam: null as Cursor,
    queryFn: pagedMovements([where("productId", "==", productId), orderBy("dateKey", "desc"), orderBy("createdAt", "desc")]),
    getNextPageParam: (last) => last.cursor,
  });
}

export interface AuditRow {
  id: string;
  action: string;
  actorId: string | null;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  meta: Record<string, unknown>;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  at: number | null;
}

export function useAuditLog(filters: { targetType: string; actorId: string }) {
  return useInfiniteQuery({
    queryKey: ["audit", filters],
    initialPageParam: null as Cursor,
    queryFn: async ({ pageParam }) => {
      const snap = await getDocs(
        query(
          collection(await db(), "auditLogs"),
          ...(filters.targetType ? [where("targetType", "==", filters.targetType)] : []),
          ...(filters.actorId ? [where("actorId", "==", filters.actorId)] : []),
          orderBy("at", "desc"),
          ...(pageParam ? [startAfter(pageParam)] : []),
          limit(PAGE),
        ),
      );
      return {
        items: snap.docs.map((d) => ({ ...(d.data() as AuditRow), id: d.id, at: millis(d.get("at")) })),
        cursor: snap.docs.length === PAGE ? snap.docs[snap.docs.length - 1]! : null,
      };
    },
    getNextPageParam: (last) => last.cursor,
  });
}

/** Recent transfers or adjustments (admin). */
export function useRecentOps(kind: "transfers" | "adjustments") {
  return useQuery({
    queryKey: ["stock-ops", kind],
    queryFn: async () => {
      const snap = await getDocs(query(collection(await db(), kind), orderBy("createdAt", "desc"), limit(20)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: millis(d.get("createdAt")) }) as Record<string, unknown> & { id: string; createdAt: number | null });
    },
  });
}

function useInvalidateStock() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["ledger"] }),
      qc.invalidateQueries({ queryKey: ["stock-ops"] }),
      qc.invalidateQueries({ queryKey: ["stock"] }),
      qc.invalidateQueries({ queryKey: ["inventory"] }),
      qc.invalidateQueries({ queryKey: productKeys.all }),
    ]);
}

export function useCreateTransfer() {
  const invalidate = useInvalidateStock();
  return useMutation({
    mutationFn: (input: TransferInput) => apiFetch<{ transferId: string; primaryMilli: number }>("/api/stock/transfers", { body: input }),
    onSuccess: () => invalidate(),
  });
}

export function useCreateAdjustment() {
  const invalidate = useInvalidateStock();
  return useMutation({
    mutationFn: (input: AdjustmentInput) => apiFetch<{ adjustmentId: string; primaryMilli: number }>("/api/stock/adjustments", { body: input }),
    onSuccess: () => invalidate(),
  });
}
