"use client";

import { useQuery } from "@tanstack/react-query";
import { getSupabase } from "@/frontend/lib/supabase";

export type NavBadgeKind = "pendingSlips" | "pendingDamage";

/**
 * Lightweight badge count queries shared with dashboard summary cache.
 * Kept isolated from heavy feature query modules so the sidebar shell stays tiny.
 */
export function useNavBadgeCount(kind: NavBadgeKind, enabled: boolean) {
  return useQuery({
    queryKey: kind === "pendingSlips" ? ["slips", "pending-count"] : ["damage", "pending-count"],
    enabled,
    staleTime: 60_000,
    refetchOnMount: false,
    queryFn: async () => {
      const table = kind === "pendingSlips" ? "loading_slips" : "damage_reports";
      const status = kind === "pendingSlips" ? "submitted" : "pending";
      const { count, error } = await getSupabase()
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("status", status);
      if (error) throw error;
      return count ?? 0;
    },
  });
}
