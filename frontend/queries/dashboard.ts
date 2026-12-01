"use client";

import { useQuery } from "@tanstack/react-query";
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  type Query,
  type Timestamp,
} from "firebase/firestore";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { toProduct } from "@/frontend/queries/products";
import { toSlip } from "@/frontend/queries/slips";
import { businessDateKey } from "@/shared/stock";
import type { Unit } from "@/shared/units";

/**
 * Dashboard reads — all small: count() aggregations (no documents
 * downloaded), one stats document, ≤ 31 daily documents, short "recent"
 * lists. Nothing scans the stock collections.
 */

async function db() {
  const fb = getClientFirebase();
  await fb.auth.authStateReady();
  return fb.db;
}

export type UnitTotals = Partial<Record<Unit, number>>;

export interface StockStats {
  total: UnitTotals;
  byGodown: Record<string, UnitTotals>;
  byCategory: Record<string, UnitTotals>;
}

export interface DailyStat {
  dateKey: string;
  in: UnitTotals;
  out: UnitTotals;
  byType: Record<string, UnitTotals>;
  finalizedSlips: number;
  reversedSlips: number;
}

export function lastNDays(n: number, end = businessDateKey()): string[] {
  const [y, m, d] = end.split("-").map(Number);
  const days: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y!, m! - 1, d! - i));
    days.push(dt.toISOString().slice(0, 10));
  }
  return days;
}

export function useDashboardCounts() {
  return useQuery({
    queryKey: ["dashboard", "counts"],
    queryFn: async () => {
      const f = await db();
      const count = async (q: Query) => (await getCountFromServer(q)).data().count;
      const today = businessDateKey();
      const [activeProducts, lowStock, activeStaff, todayStats] = await Promise.all([
        count(query(collection(f, "products"), where("status", "==", "active"))),
        count(query(collection(f, "products"), where("status", "==", "active"), where("lowStock", "==", true))),
        count(query(collection(f, "users"), where("role", "==", "staff"), where("active", "==", true))),
        getDoc(doc(f, "dailyStats", today)),
      ]);
      return { activeProducts, lowStock, activeStaff, finalizedToday: Number(todayStats.get("finalizedSlips") ?? 0) };
    },
    staleTime: 15_000,
  });
}

export function useStockStats() {
  return useQuery({
    queryKey: ["dashboard", "stock"],
    queryFn: async () => {
      const snap = await getDoc(doc(await db(), "stats", "stock"));
      const d = snap.data() ?? {};
      return { total: d.total ?? {}, byGodown: d.byGodown ?? {}, byCategory: d.byCategory ?? {} } as StockStats;
    },
  });
}

export function useDailyStats(from: string, to: string) {
  return useQuery({
    queryKey: ["dashboard", "daily", from, to],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(await db(), "dailyStats"), where("dateKey", ">=", from), where("dateKey", "<=", to), orderBy("dateKey"), limit(400)),
      );
      return new Map(
        snap.docs.map((d) => {
          const x = d.data();
          return [
            String(x.dateKey),
            { dateKey: String(x.dateKey), in: x.in ?? {}, out: x.out ?? {}, byType: x.byType ?? {}, finalizedSlips: x.finalizedSlips ?? 0, reversedSlips: x.reversedSlips ?? 0 } as DailyStat,
          ];
        }),
      );
    },
  });
}

export function useLowStockProducts(n = 8) {
  return useQuery({
    queryKey: ["dashboard", "low", n],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(await db(), "products"), where("status", "==", "active"), where("lowStock", "==", true), orderBy("tileCodeNorm"), limit(n)),
      );
      return snap.docs.map(toProduct);
    },
  });
}

export function useRecentSlips(n = 6) {
  return useQuery({
    queryKey: ["dashboard", "slips", n],
    queryFn: async () => {
      const snap = await getDocs(query(collection(await db(), "loadingSlips"), orderBy("createdAt", "desc"), limit(n)));
      return snap.docs.map(toSlip);
    },
  });
}

export function useRecentMovements(n = 6) {
  return useQuery({
    queryKey: ["dashboard", "moves", n],
    queryFn: async () => {
      const snap = await getDocs(query(collection(await db(), "stockMovements"), orderBy("dateKey", "desc"), orderBy("createdAt", "desc"), limit(n)));
      return snap.docs.map((d) => ({
        id: d.id,
        type: d.get("type") as string,
        productName: d.get("productName") as string,
        godownName: d.get("godownName") as string,
        qtyMilli: d.get("qtyMilli") as number,
        unit: (d.get("unitsSnapshot.primary") ?? "box") as Unit,
        by: d.get("performedByName") as string,
        at: (d.get("createdAt") as Timestamp | undefined)?.toMillis?.() ?? null,
      }));
    },
  });
}
