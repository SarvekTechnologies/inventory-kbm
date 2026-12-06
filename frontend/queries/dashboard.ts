"use client";

import { useQuery } from "@tanstack/react-query";
import { toClientError, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";

/**
 * Admin dashboard numbers. Each is a count (`head: true`, no rows sent)
 * or one small aggregate, fetched only when the dashboard is open.
 */

function countOf(res: { count: number | null; error: { code?: string; message: string } | null }): number {
  if (res.error) throw toClientError(res.error);
  return res.count ?? 0;
}

/** Midnight today in India, as an ISO timestamp. */
function startOfTodayIST(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 330 * 60_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 330 * 60_000).toISOString();
}

export interface DashboardCounts {
  products: number;
  lowStock: number;
  waitingSlips: number;
  finalizedToday: number;
}

export function useDashboardCounts() {
  return useQuery({
    queryKey: ["dashboard", "counts"],
    staleTime: 60_000,
    queryFn: async (): Promise<DashboardCounts> => {
      const today = startOfTodayIST();
      const sb = getSupabase();
      const head = { count: "exact", head: true } as const;
      const [products, lowStock, waitingSlips, finalizedToday] = await Promise.all([
        sb.from("products").select("id", head).eq("active", true),
        sb.from("products").select("id", head).eq("active", true).eq("is_low_stock", true),
        sb.from("loading_slips").select("id", head).eq("status", "submitted"),
        sb.from("loading_slips").select("id", head).eq("status", "finalized").gte("finalized_at", today),
      ]);
      return {
        products: countOf(products),
        lowStock: countOf(lowStock),
        waitingSlips: countOf(waitingSlips),
        finalizedToday: countOf(finalizedToday),
      };
    },
  });
}

export interface CompanySummary {
  companyId: string;
  companyName: string;
  products: number;
  lowStock: number;
  /** In godowns. */
  totalPieces: number;
  totalSqft: number;
  /** In display areas. */
  displayPieces: number;
  displaySqft: number;
  /** Damaged, kept apart in the godowns. */
  damagedPieces: number;
  damagedSqft: number;
}

export function useCompanySummary() {
  return useQuery({
    queryKey: ["dashboard", "company-summary"],
    staleTime: 60_000,
    queryFn: async (): Promise<CompanySummary[]> =>
      unwrap(await getSupabase().rpc("company_stock_summary")).map((r) => ({
        companyId: r.company_id,
        companyName: r.company_name,
        products: Number(r.products),
        lowStock: Number(r.low_stock),
        totalPieces: Number(r.total_pieces),
        totalSqft: Number(r.total_sqft),
        displayPieces: Number(r.display_pieces),
        displaySqft: Number(r.display_sqft),
        damagedPieces: Number(r.damaged_pieces),
        damagedSqft: Number(r.damaged_sqft),
      })),
  });
}
