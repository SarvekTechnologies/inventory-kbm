"use client";

import { useQuery } from "@tanstack/react-query";
import { getSupabase } from "@/frontend/lib/supabase";

/**
 * Number of slips waiting for the admin (status "submitted"). A single
 * count query — no rows are downloaded, no live listener, no polling:
 * it refreshes when the window regains focus or after slip actions.
 */
export function usePendingSlipCountQuery(enabled: boolean) {
  return useQuery({
    queryKey: ["slips", "pending-count"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { count, error } = await getSupabase()
        .from("loading_slips")
        .select("id", { count: "exact", head: true })
        .eq("status", "submitted");
      if (error) throw error;
      return count ?? 0;
    },
  });
}
