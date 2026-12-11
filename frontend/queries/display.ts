"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertOnline, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { inventoryKeys } from "@/frontend/queries/inventory";
import { fetchNames } from "@/frontend/queries/stock";
import { likeContains, retentionCutoffIso, searchTerm, type StockUnit } from "@/shared/catalog";

/**
 * Display areas. Pieces on display are out of the godown (not available
 * for slips) but still part of the physical stock:
 *   physical = godown stock (products.total_qty) + display (products.display_total).
 * Transfers and returns go through database functions (one transaction each).
 */

export const displayKeys = {
  all: ["display"] as const,
  locations: ["display", "locations"] as const,
  stock: (f: DisplayStockFilters) => ["display", "stock", f] as const,
  atLocation: (locationId: string) => ["display", "at", locationId] as const,
  history: (f: DisplayHistoryFilters) => ["display", "history", f] as const,
};

// ── Locations ────────────────────────────────────────────────────────────

export interface DisplayLocation {
  id: string;
  area: string;
  floor: string | null;
  section: string | null;
  spot: string | null;
  description: string | null;
  active: boolean;
}

export type DisplayLocationInput = Omit<DisplayLocation, "id">;

/** "Front Display · Ground · Wall · Panel 2" */
export function locationLabel(l: Pick<DisplayLocation, "area" | "floor" | "section" | "spot">): string {
  return [l.area, l.floor, l.section, l.spot].map((x) => x?.trim()).filter(Boolean).join(" · ");
}

/** The exact spot within its area: "Ground · Wall · Panel 2". */
export function spotLabel(l: Pick<DisplayLocation, "floor" | "section" | "spot">): string {
  return [l.floor, l.section, l.spot].map((x) => x?.trim()).filter(Boolean).join(" · ") || "Whole area";
}

export function useDisplayLocations() {
  return useQuery({
    queryKey: displayKeys.locations,
    staleTime: 60_000,
    queryFn: async (): Promise<DisplayLocation[]> =>
      unwrap(
        await getSupabase()
          .from("display_locations")
          .select("id, area, floor, section, spot, description, active")
          .order("area")
          .order("floor")
          .order("section")
          .order("spot"),
      ),
  });
}

const clean = (v: string | null) => (v && v.trim() ? v.trim() : null);

export function useSaveDisplayLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: DisplayLocationInput }) => {
      assertOnline();
      const row = {
        area: values.area.trim(),
        floor: clean(values.floor),
        section: clean(values.section),
        spot: clean(values.spot),
        description: clean(values.description),
        active: values.active,
      };
      const sb = getSupabase();
      if (id) unwrap(await sb.from("display_locations").update(row).eq("id", id).select("id").single());
      else unwrap(await sb.from("display_locations").insert(row).select("id").single());
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: displayKeys.all }),
  });
}

export function useDeleteDisplayLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      assertOnline();
      return unwrap(await getSupabase().rpc("delete_display_location_permanently", { p_id: id }));
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: displayKeys.all });
      void qc.invalidateQueries({ queryKey: inventoryKeys.all });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

// ── What is on display ───────────────────────────────────────────────────

export interface DisplayStockFilters {
  companyId: string;
  sizeId: string;
  q: string;
  locationId: string;
}

export const EMPTY_DISPLAY_FILTERS: DisplayStockFilters = { companyId: "", sizeId: "", q: "", locationId: "" };

export interface DisplayStockRow {
  productId: string;
  tileCode: string;
  imagePath: string | null;
  companyName: string;
  sizeLabel: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  locationId: string;
  location: DisplayLocation;
  sourceGodownId: string;
  sourceGodown: string;
  qty: number;
  placedAt: string;
}

const STOCK_COLUMNS =
  "product_id, location_id, source_godown_id, qty, placed_at, " +
  "products!inner(tile_code, tile_code_norm, image_path, stock_unit, pieces_per_box, company_id, size_id, companies(name), sizes(label)), " +
  "display_locations!inner(id, area, floor, section, spot, description, active), godowns(name)";

interface RawDisplayStock {
  product_id: string;
  location_id: string;
  source_godown_id: string;
  qty: number;
  placed_at: string;
  products: {
    tile_code: string;
    image_path: string | null;
    stock_unit: StockUnit;
    pieces_per_box: number | null;
    companies: { name: string } | null;
    sizes: { label: string } | null;
  };
  display_locations: DisplayLocation;
  godowns: { name: string } | null;
}

function toDisplayRow(r: RawDisplayStock): DisplayStockRow {
  return {
    productId: r.product_id,
    tileCode: r.products.tile_code,
    imagePath: r.products.image_path,
    companyName: r.products.companies?.name ?? "",
    sizeLabel: r.products.sizes?.label ?? "",
    unit: r.products.stock_unit,
    piecesPerBox: r.products.pieces_per_box,
    locationId: r.location_id,
    location: r.display_locations,
    sourceGodownId: r.source_godown_id,
    sourceGodown: r.godowns?.name ?? "",
    qty: Number(r.qty),
    placedAt: r.placed_at,
  };
}

const STOCK_PAGE = 50;

export function useDisplayStock(f: DisplayStockFilters) {
  return useInfiniteQuery({
    queryKey: displayKeys.stock(f),
    initialPageParam: 0,
    staleTime: 15_000,
    queryFn: async ({ pageParam }) => {
      let q = getSupabase().from("display_stock").select(STOCK_COLUMNS).gt("qty", 0);
      if (f.companyId) q = q.eq("products.company_id", f.companyId);
      if (f.sizeId) q = q.eq("products.size_id", f.sizeId);
      if (f.locationId) q = q.eq("location_id", f.locationId);
      const term = searchTerm(f.q);
      if (term) q = q.ilike("products.tile_code_norm", likeContains(term));
      const rows = (unwrap(
        await q.order("placed_at", { ascending: false }).range(pageParam, pageParam + STOCK_PAGE - 1),
      ) as unknown as RawDisplayStock[]).map(toDisplayRow);
      return { rows, next: rows.length === STOCK_PAGE ? pageParam + STOCK_PAGE : null };
    },
    getNextPageParam: (last) => last.next,
  });
}

/** Tiles on display at one place, one line per tile (all source godowns added up). */
export function useDisplayAtLocation(locationId: string) {
  return useQuery({
    queryKey: displayKeys.atLocation(locationId),
    enabled: Boolean(locationId),
    queryFn: async () => {
      const rows = (unwrap(
        await getSupabase().from("display_stock").select(STOCK_COLUMNS).eq("location_id", locationId).gt("qty", 0),
      ) as unknown as RawDisplayStock[]).map(toDisplayRow);
      const byTile = new Map<string, DisplayStockRow & { sources: string[] }>();
      for (const r of rows) {
        const seen = byTile.get(r.productId);
        if (seen) {
          seen.qty += r.qty;
          if (!seen.sources.includes(r.sourceGodown)) seen.sources.push(r.sourceGodown);
        } else byTile.set(r.productId, { ...r, sources: [r.sourceGodown] });
      }
      return [...byTile.values()].sort((a, b) => a.tileCode.localeCompare(b.tileCode));
    },
  });
}

/** Display places holding one tile, with how much is at each. */
export function useProductDisplay(productId: string | null) {
  return useQuery({
    queryKey: ["display", "product", productId ?? ""],
    enabled: Boolean(productId),
    queryFn: async () =>
      (unwrap(
        await getSupabase().from("display_stock").select(STOCK_COLUMNS).eq("product_id", productId!).gt("qty", 0),
      ) as unknown as RawDisplayStock[]).map(toDisplayRow),
  });
}

// ── Transfer and return ──────────────────────────────────────────────────

function useRefreshDisplay() {
  const qc = useQueryClient();
  return (productId: string) => {
    void qc.invalidateQueries({ queryKey: displayKeys.all });
    void qc.invalidateQueries({ queryKey: inventoryKeys.all });
    void qc.invalidateQueries({ queryKey: inventoryKeys.product(productId) });
    void qc.invalidateQueries({ queryKey: ["ledger"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
}

export interface DisplayResult {
  id: number;
  txn_no: string;
}

export function useTransferToDisplay() {
  const refresh = useRefreshDisplay();
  return useMutation({
    mutationFn: async (v: { productId: string; godownId: string; locationId: string; qty: number; note?: string }) => {
      assertOnline();
      return unwrap(
        await getSupabase().rpc("transfer_to_display", {
          p_product_id: v.productId,
          p_godown_id: v.godownId,
          p_location_id: v.locationId,
          p_qty: v.qty,
          p_note: v.note || undefined,
        }),
      ) as unknown as DisplayResult;
    },
    onSuccess: (_d, v) => refresh(v.productId),
  });
}

export function useReturnFromDisplay() {
  const refresh = useRefreshDisplay();
  return useMutation({
    mutationFn: async (v: { productId: string; locationId: string; toGodownId: string; qty: number; note?: string }) => {
      assertOnline();
      return unwrap(
        await getSupabase().rpc("return_from_display", {
          p_product_id: v.productId,
          p_location_id: v.locationId,
          p_to_godown_id: v.toGodownId,
          p_qty: v.qty,
          p_note: v.note || undefined,
        }),
      ) as unknown as DisplayResult;
    },
    onSuccess: (_d, v) => refresh(v.productId),
  });
}

// ── History ──────────────────────────────────────────────────────────────

export interface DisplayHistoryFilters {
  q: string;
  kind: "" | "transfer" | "return";
  locationId: string;
  /** YYYY-MM-DD, India time, inclusive. */
  from: string;
  to: string;
}

export const EMPTY_HISTORY_FILTERS: DisplayHistoryFilters = { q: "", kind: "", locationId: "", from: "", to: "" };

export interface DisplayMovement {
  id: number;
  txnNo: string;
  kind: "transfer" | "return";
  tileCode: string;
  companyName: string;
  qty: number;
  unit: StockUnit;
  piecesPerBox: number | null;
  godown: string;
  location: string;
  note: string | null;
  createdAt: string;
  byName: string | null;
}

const HISTORY_PAGE = 25;
const istMidnight = (day: string, addDays = 0) => new Date(Date.parse(`${day}T00:00:00+05:30`) + addDays * 86_400_000).toISOString();

export function useDisplayHistory(f: DisplayHistoryFilters) {
  return useInfiniteQuery({
    queryKey: displayKeys.history(f),
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      let q = getSupabase()
        .from("display_movements")
        .select(
          "id, txn_no, kind, qty, unit, note, created_at, created_by, godowns(name), display_locations(area, floor, section, spot), " +
            "products!inner(tile_code, tile_code_norm, pieces_per_box, companies(name))",
        );
      if (f.kind) q = q.eq("kind", f.kind);
      if (f.locationId) q = q.eq("location_id", f.locationId);
      const minIso = retentionCutoffIso();
      const effectiveFrom = f.from ? (istMidnight(f.from) > minIso ? istMidnight(f.from) : minIso) : minIso;
      q = q.gte("created_at", effectiveFrom);
      if (f.to) q = q.lt("created_at", istMidnight(f.to, 1));
      const term = searchTerm(f.q);
      // "DSP-12" finds a transaction id; anything else is part of a tile code.
      if (term && /^dsp/i.test(term)) q = q.ilike("txn_no", likeContains(term.toUpperCase()));
      else if (term) q = q.ilike("products.tile_code_norm", likeContains(term));
      if (pageParam !== null) q = q.lt("id", pageParam);
      const rows = unwrap(await q.order("id", { ascending: false }).limit(HISTORY_PAGE)) as unknown as {
        id: number;
        txn_no: string;
        kind: "transfer" | "return";
        qty: number;
        unit: StockUnit;
        note: string | null;
        created_at: string;
        created_by: string | null;
        godowns: { name: string } | null;
        display_locations: Pick<DisplayLocation, "area" | "floor" | "section" | "spot"> | null;
        products: { tile_code: string; pieces_per_box: number | null; companies: { name: string } | null };
      }[];
      const names = await fetchNames(rows.map((r) => r.created_by));
      const items: DisplayMovement[] = rows.map((r) => ({
        id: r.id,
        txnNo: r.txn_no,
        kind: r.kind,
        tileCode: r.products.tile_code,
        companyName: r.products.companies?.name ?? "",
        qty: Number(r.qty),
        unit: r.unit,
        piecesPerBox: r.products.pieces_per_box,
        godown: r.godowns?.name ?? "",
        location: r.display_locations ? locationLabel(r.display_locations) : "",
        note: r.note,
        createdAt: r.created_at,
        byName: r.created_by ? (names.get(r.created_by) ?? null) : null,
      }));
      return { items, next: rows.length === HISTORY_PAGE ? rows[rows.length - 1]!.id : null };
    },
    getNextPageParam: (last) => last.next,
  });
}

export function useDeleteDisplayMovement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      assertOnline();
      return unwrap(await getSupabase().rpc("delete_display_movement_permanently", { p_id: id }));
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["display", "history"] }),
  });
}
