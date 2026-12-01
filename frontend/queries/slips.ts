"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type DocumentSnapshot,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Timestamp,
} from "firebase/firestore";
import { useEffect, useState } from "react";
import { apiFetch } from "@/frontend/lib/api-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { productKeys } from "@/frontend/queries/products";
import { stockKeys } from "@/frontend/queries/stock";
import { slipEqualities, type Slip, type SlipFilters, type SlipSaveInput, type SlipStatus } from "@/shared/slips";

const PAGE = 20;
const millis = (v: unknown) => (v && typeof (v as Timestamp).toMillis === "function" ? (v as Timestamp).toMillis() : null);

export function toSlip(snap: DocumentSnapshot<DocumentData>): Slip {
  const d = snap.data() ?? {};
  return {
    id: snap.id,
    slipNumber: d.slipNumber,
    status: d.status,
    staffId: d.staffId,
    staffName: d.staffName,
    customerName: d.customerName ?? "",
    vehicleNumber: d.vehicleNumber ?? "",
    remarks: d.remarks ?? "",
    lines: d.lines ?? [],
    godownIds: d.godownIds ?? [],
    dateKey: d.dateKey,
    createdAt: millis(d.createdAt),
    updatedAt: millis(d.updatedAt),
    submittedAt: millis(d.submittedAt),
    finalizedAt: millis(d.finalizedAt),
    finalizedBy: d.finalizedBy ?? null,
    finalizedByName: d.finalizedByName ?? null,
    finalizedDateKey: d.finalizedDateKey ?? null,
    rejectedAt: millis(d.rejectedAt),
    rejectedByName: d.rejectedByName ?? null,
    rejectionReason: d.rejectionReason ?? null,
    cancelledAt: millis(d.cancelledAt),
    reversedAt: millis(d.reversedAt),
    reversedByName: d.reversedByName ?? null,
    reversalReason: d.reversalReason ?? null,
    correctedByName: d.correctedByName ?? null,
  };
}

export const slipKeys = {
  all: ["slips"] as const,
  mine: (uid: string, status: string) => ["slips", "mine", uid, status] as const,
  admin: (f: SlipFilters) => ["slips", "admin", f] as const,
  detail: (id: string) => ["slips", "detail", id] as const,
};

async function db() {
  const fb = getClientFirebase();
  await fb.auth.authStateReady();
  return fb.db;
}

type Cursor = QueryDocumentSnapshot<DocumentData> | null;

function paged(constraints: QueryConstraint[]) {
  return async ({ pageParam }: { pageParam: Cursor }) => {
    const snap = await getDocs(
      query(collection(await db(), "loadingSlips"), ...constraints, ...(pageParam ? [startAfter(pageParam)] : []), limit(PAGE)),
    );
    return { items: snap.docs.map(toSlip), cursor: snap.docs.length === PAGE ? snap.docs[snap.docs.length - 1]! : null };
  };
}

/** Staff: own slips, newest first (rules require the staffId filter). */
export function useMySlips(uid: string, status: SlipStatus | "") {
  return useInfiniteQuery({
    queryKey: slipKeys.mine(uid, status),
    initialPageParam: null as Cursor,
    queryFn: paged([where("staffId", "==", uid), ...(status ? [where("status", "==", status)] : []), orderBy("createdAt", "desc")]),
    getNextPageParam: (last) => last.cursor,
  });
}

/** Admin: all slips with filters (date, staff, godown, status) or an exact slip number. */
export function useAdminSlips(filters: SlipFilters) {
  const number = filters.slipNumber.trim().toUpperCase();
  return useInfiniteQuery({
    queryKey: slipKeys.admin(filters),
    initialPageParam: null as Cursor,
    queryFn: paged(
      number
        ? [where("slipNumber", "==", number)]
        : [
            ...slipEqualities(filters).map(([f, v]) => where(f, "==", v)),
            ...(filters.godownId ? [where("godownIds", "array-contains", filters.godownId)] : []),
            orderBy("createdAt", "desc"),
          ],
    ),
    getNextPageParam: (last) => last.cursor,
  });
}

export function useSlip(id: string) {
  return useQuery({
    queryKey: slipKeys.detail(id),
    queryFn: async () => {
      const snap = await getDoc(doc(await db(), "loadingSlips", id));
      return snap.exists() ? toSlip(snap) : null;
    },
  });
}

/**
 * Live count of submitted slips for the admin nav badge — the one place a
 * real-time listener is worth it. Bounded (limit 100).
 */
export function usePendingSlipCount(enabled: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let unsubscribe = () => {};
    let cancelled = false;
    void db().then((firestore) => {
      if (cancelled) return;
      unsubscribe = onSnapshot(
        query(collection(firestore, "loadingSlips"), where("status", "==", "submitted"), limit(100)),
        (snap) => setCount(snap.size),
        () => setCount(null),
      );
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [enabled]);
  return count;
}

function useInvalidateSlips() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: slipKeys.all });
}

export function useSaveSlip(id: string | null) {
  const invalidate = useInvalidateSlips();
  return useMutation({
    mutationFn: (input: SlipSaveInput) =>
      id
        ? apiFetch<{ id: string; status: SlipStatus }>(`/api/slips/${id}`, { method: "PATCH", body: input })
        : apiFetch<{ id: string; status: SlipStatus; slipNumber: string }>("/api/slips", { body: input }),
    onSuccess: () => invalidate(),
  });
}

export function useSlipAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, body }: { action: "submit" | "cancel" | "duplicate" | "reject" | "finalize" | "reverse"; body?: unknown }) =>
      apiFetch<{ id: string }>(`/api/slips/${id}/${action}`, { body: body ?? {} }),
    onSuccess: async (_res, { action }) => {
      await qc.invalidateQueries({ queryKey: slipKeys.all });
      if (action === "finalize" || action === "reverse") {
        // Stock changed.
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["inventory"] }),
          qc.invalidateQueries({ queryKey: productKeys.all }),
          qc.invalidateQueries({ queryKey: ["stock"] }),
        ]);
      }
    },
  });
}

export { stockKeys };
