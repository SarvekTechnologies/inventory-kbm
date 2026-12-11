"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { asRecord, formatAuditDetails, type AuditLookups } from "@/frontend/lib/audit-format";
import { assertOnline, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { locationLabel } from "@/frontend/queries/display";
import { fetchNames, MOVEMENT_COLUMNS, toMovement, type Movement } from "@/frontend/queries/stock";
import { isUuid, retentionCutoffIso } from "@/shared/catalog";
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
      const minIso = retentionCutoffIso();
      const effectiveFrom = f.from ? (istMidnight(f.from) > minIso ? istMidnight(f.from) : minIso) : minIso;
      q = q.gte("created_at", effectiveFrom);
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
  details: string[];
}

export function useAuditLog(action: string) {
  return useInfiniteQuery({
    queryKey: ["audit", action],
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      const supabase = getSupabase();
      let q = supabase
        .from("audit_logs")
        .select("id, created_at, action, entity_type, entity_id, actor_id, changes")
        .gte("created_at", retentionCutoffIso());
      if (action) q = q.like("action", `${action}%`);
      if (pageParam !== null) q = q.lt("id", pageParam);
      const rows = unwrap(await q.order("id", { ascending: false }).limit(PAGE));

      const productIds = new Set<string>();
      const slipIds = new Set<string>();
      const godownIds = new Set<string>();
      const locationIds = new Set<string>();
      const profileIds: (string | null)[] = rows.map((r) => r.actor_id);

      for (const r of rows) {
        const c = asRecord(r.changes);
        if (r.entity_type === "product" && isUuid(r.entity_id)) productIds.add(r.entity_id);
        if (isUuid(c?.product_id)) productIds.add(c.product_id);
        if (r.entity_type === "slip" && isUuid(r.entity_id) && typeof c?.slip_no !== "string") slipIds.add(r.entity_id);
        if (isUuid(c?.godown_id)) godownIds.add(c.godown_id);
        if (isUuid(c?.from)) godownIds.add(c.from);
        if (isUuid(c?.to)) godownIds.add(c.to);
        if (isUuid(c?.location_id)) locationIds.add(c.location_id);
        if (r.entity_type === "profile" && isUuid(r.entity_id)) profileIds.push(r.entity_id);
      }

      const [names, prodRes, slipRes, godownRes, locRes] = await Promise.all([
        fetchNames(profileIds).catch(() => new Map<string, string>()),
        productIds.size ? supabase.from("products").select("id, tile_code").in("id", [...productIds]) : Promise.resolve({ data: [] as { id: string; tile_code: string }[], error: null }),
        slipIds.size ? supabase.from("loading_slips").select("id, slip_no").in("id", [...slipIds]) : Promise.resolve({ data: [] as { id: string; slip_no: string }[], error: null }),
        godownIds.size ? supabase.from("godowns").select("id, name").in("id", [...godownIds]) : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
        locationIds.size ? supabase.from("display_locations").select("id, area, floor, section, spot").in("id", [...locationIds]) : Promise.resolve({ data: [] as { id: string; area: string; floor: string | null; section: string | null; spot: string | null }[], error: null }),
      ]);

      const lookups: AuditLookups = {
        products: new Map((prodRes.data ?? []).map((p) => [p.id, p.tile_code])),
        slips: new Map((slipRes.data ?? []).map((s) => [s.id, s.slip_no])),
        godowns: new Map((godownRes.data ?? []).map((g) => [g.id, g.name])),
        locations: new Map((locRes.data ?? []).map((l) => [l.id, locationLabel(l)])),
        profiles: names,
      };

      const items: AuditEntry[] = rows.map((r) => {
        const entry = {
          id: r.id,
          createdAt: r.created_at,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          actorName: r.actor_id ? (names.get(r.actor_id) ?? null) : null,
          changes: r.changes,
        };
        return { ...entry, details: formatAuditDetails(entry, lookups) };
      });
      return { items, next: rows.length === PAGE ? rows[rows.length - 1]!.id : null };
    },
    getNextPageParam: (last) => last.next,
  });
}

export function useDeleteAuditLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      assertOnline();
      return unwrap(await getSupabase().rpc("delete_audit_log_permanently", { p_id: id }));
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["audit"] }),
  });
}

export function useClearAuditLogs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      assertOnline();
      return unwrap(await getSupabase().rpc("clear_audit_logs")) as { deleted: number };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["audit"] }),
  });
}

export function useDeleteStockMovement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      assertOnline();
      return unwrap(await getSupabase().rpc("delete_stock_movement_permanently", { p_id: id }));
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["ledger"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}
