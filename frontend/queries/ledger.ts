"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { fetchNames, MOVEMENT_COLUMNS, toMovement, type Movement } from "@/frontend/queries/stock";
import type { Json } from "@/shared/database.types";

/** Stock ledger and activity log: newest first, 25 per page (admin only by RLS). */

const PAGE = 25;

export interface LedgerFilters {
  productId: string;
  godownId: string;
  kind: Movement["kind"] | "";
  /** YYYY-MM-DD (inclusive), India time. */
  from: string;
  to: string;
}

export const EMPTY_LEDGER_FILTERS: LedgerFilters = { productId: "", godownId: "", kind: "", from: "", to: "" };

/** YYYY-MM-DD in India → ISO instant at local midnight. */
function istMidnight(day: string, addDays = 0): string {
  const t = Date.parse(`${day}T00:00:00+05:30`) + addDays * 86_400_000;
  return new Date(t).toISOString();
}

export function useLedger(f: LedgerFilters) {
  return useInfiniteQuery({
    queryKey: ["ledger", "list", f],
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      let q = getSupabase().from("stock_movements").select(MOVEMENT_COLUMNS);
      if (f.productId) q = q.eq("product_id", f.productId);
      if (f.godownId) q = q.eq("godown_id", f.godownId);
      if (f.kind) q = q.eq("kind", f.kind);
      if (f.from) q = q.gte("created_at", istMidnight(f.from));
      if (f.to) q = q.lt("created_at", istMidnight(f.to, 1));
      // ids grow with time, so "id < last id" pages through newest-first.
      if (pageParam !== null) q = q.lt("id", pageParam);
      const rows = unwrap(await q.order("id", { ascending: false }).limit(PAGE)) as unknown as Parameters<typeof toMovement>[0][];
      const names = await fetchNames(rows.map((r) => r.created_by));
      const items = rows.map((r) => toMovement(r, names));
      return { items, next: rows.length === PAGE ? rows[rows.length - 1]!.id : null };
    },
    getNextPageParam: (last) => last.next,
  });
}

export interface AuditEntry {
  id: number;
  createdAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  changes: Json | null;
}

export function useAuditLog(action: string) {
  return useInfiniteQuery({
    queryKey: ["audit", action],
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      let q = getSupabase().from("audit_logs").select("id, created_at, action, entity_type, entity_id, actor_id, changes");
      if (action) q = q.like("action", `${action}%`);
      if (pageParam !== null) q = q.lt("id", pageParam);
      const rows = unwrap(await q.order("id", { ascending: false }).limit(PAGE));
      const names = await fetchNames(rows.map((r) => r.actor_id));
      const items: AuditEntry[] = rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        actorName: r.actor_id ? (names.get(r.actor_id) ?? null) : null,
        changes: r.changes,
      }));
      return { items, next: rows.length === PAGE ? rows[rows.length - 1]!.id : null };
    },
    getNextPageParam: (last) => last.next,
  });
}
