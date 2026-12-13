"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { markSynced } from "@/frontend/lib/sync-status";
import type { Database } from "@/shared/database.types";
import {
  afterCursorFilter,
  likeContains,
  PRODUCTS_PAGE_SIZE,
  searchTerm,
  type ProductCursor,
  type ProductFilters,
  type StockUnit,
} from "@/shared/catalog";
import type { SlipStatus } from "@/shared/slips";

/**
 * Inventory reads:
 *  - Server-side filtered, searched, and paginated (`search_inventory_page` / keyset paging);
 *  - Per-godown stock and detailed received/sold stock history load only when a product is opened.
 */

export interface ProductRow {
  id: string;
  tileCode: string;
  tileCodeNorm: string;
  companyId: string;
  companyName: string;
  sizeId: string;
  sizeLabel: string;
  categoryId: string | null;
  categoryName: string | null;
  unit: StockUnit;
  sqftPerPiece: number | null;
  /** This tile's own box size (null = not set). */
  piecesPerBox: number | null;
  sqftPerBox: number | null;
  lowStockThreshold: number;
  /** Stock in the godowns (available for slips). */
  totalQty: number;
  /** Stock out in display areas. Physical stock = totalQty + displayTotal + damagedTotal. */
  displayTotal: number;
  /** Damaged stock kept apart in the godowns. */
  damagedTotal: number;
  isLowStock: boolean;
  imagePath: string | null;
  /** Extra photos (imagePath is the main one). */
  photoPaths: string[];
  active: boolean;
  updatedAt: string;
  /** Present when filtered to a specific godown (available stock in that godown only). */
  godownQty?: number | null;
  /** Present when filtered to a specific godown (damaged stock in that godown only). */
  godownDamagedQty?: number | null;
}

export const PRODUCT_COLUMNS =
  "id, tile_code, tile_code_norm, company_id, size_id, category_id, stock_unit, sqft_per_piece, pieces_per_box, sqft_per_box, low_stock_threshold, total_qty, display_total, damaged_total, is_low_stock, image_path, photo_paths, active, updated_at, companies(name), sizes(label), categories(name)";

/** Leaner column list for paged lists and pickers (skips extra photo_paths & updated_at). */
export const PRODUCT_LIST_COLUMNS =
  "id, tile_code, tile_code_norm, company_id, size_id, category_id, stock_unit, sqft_per_piece, pieces_per_box, sqft_per_box, low_stock_threshold, total_qty, display_total, damaged_total, is_low_stock, image_path, active, companies(name), sizes(label), categories(name)";

interface RawProduct {
  id: string;
  tile_code: string;
  tile_code_norm: string | null;
  company_id: string;
  size_id: string;
  category_id: string | null;
  stock_unit: StockUnit;
  sqft_per_piece: number | null;
  pieces_per_box: number | null;
  sqft_per_box: number | null;
  low_stock_threshold: number;
  total_qty: number;
  display_total: number;
  damaged_total: number | null;
  is_low_stock: boolean | null;
  image_path: string | null;
  photo_paths?: string[] | null;
  active: boolean;
  updated_at?: string;
  companies: { name: string } | null;
  sizes: { label: string } | null;
  categories: { name: string } | null;
}

export function toProductRow(r: RawProduct): ProductRow {
  return {
    id: r.id,
    tileCode: r.tile_code,
    tileCodeNorm: r.tile_code_norm ?? "",
    companyId: r.company_id,
    companyName: r.companies?.name ?? "",
    sizeId: r.size_id,
    sizeLabel: r.sizes?.label ?? "",
    categoryId: r.category_id,
    categoryName: r.categories?.name ?? null,
    unit: r.stock_unit,
    sqftPerPiece: r.sqft_per_piece === null ? null : Number(r.sqft_per_piece),
    piecesPerBox: r.pieces_per_box,
    sqftPerBox: r.sqft_per_box === null ? null : Number(r.sqft_per_box),
    lowStockThreshold: Number(r.low_stock_threshold),
    totalQty: Number(r.total_qty),
    displayTotal: Number(r.display_total ?? 0),
    damagedTotal: Number(r.damaged_total ?? 0),
    isLowStock: Boolean(r.is_low_stock),
    imagePath: r.image_path,
    photoPaths: r.photo_paths ?? [],
    active: r.active,
    updatedAt: r.updated_at ?? "",
  };
}

export const inventoryKeys = {
  all: ["inventory"] as const,
  products: (f: ProductFilters) => ["inventory", "products", f] as const,
  search: (f: ProductFilters) => ["inventory", "search", f] as const,
  product: (id: string) => ["inventory", "product", id] as const,
  stock: (productId: string) => ["inventory", "stock", productId] as const,
};

export interface ProductPage {
  rows: ProductRow[];
  next: ProductCursor | null;
}

/**
 * One page of products (used by ProductFinder & simple keyset paging).
 */
export async function fetchProductPage(f: ProductFilters, cursor: ProductCursor | null, pageSize = PRODUCTS_PAGE_SIZE): Promise<ProductPage> {
  if (f.sizeIds.length <= 1) {
    const rows = await fetchRows(f, f.sizeIds[0] ?? null, cursor, pageSize);
    markSynced(false);
    const last = rows[rows.length - 1];
    return { rows, next: rows.length === pageSize && last ? { code: last.tileCodeNorm, id: last.id } : null };
  }
  const found = cursor?.size ? f.sizeIds.indexOf(cursor.size) : 0;
  const start = Math.max(found, 0);
  const firstSize = f.sizeIds[start]!;
  const firstBatch = await fetchRows(f, firstSize, found >= 0 ? cursor : null, pageSize);
  if (firstBatch.length === pageSize) {
    const last = firstBatch[firstBatch.length - 1]!;
    markSynced(false);
    return { rows: firstBatch, next: { code: last.tileCodeNorm, id: last.id, size: firstSize } };
  }
  const rows: ProductRow[] = [...firstBatch];
  const restSizes = f.sizeIds.slice(start + 1);
  if (restSizes.length > 0) {
    const remainingNeed = pageSize - rows.length;
    const restBatches = await Promise.all(restSizes.map((size) => fetchRows(f, size, null, remainingNeed)));
    for (let j = 0; j < restSizes.length; j++) {
      const size = restSizes[j]!;
      const need = pageSize - rows.length;
      const got = restBatches[j]!.slice(0, need);
      rows.push(...got);
      if (rows.length === pageSize && got.length > 0) {
        const last = got[got.length - 1]!;
        markSynced(false);
        return { rows, next: { code: last.tileCodeNorm, id: last.id, size } };
      }
    }
  }
  markSynced(false);
  return { rows, next: null };
}

async function fetchRows(f: ProductFilters, sizeId: string | null, cursor: ProductCursor | null, limit: number): Promise<ProductRow[]> {
  let q = getSupabase()
    .from("products")
    .select(PRODUCT_LIST_COLUMNS)
    .eq("active", f.status === "active");
  if (f.companyId) q = q.eq("company_id", f.companyId);
  if (sizeId) q = q.eq("size_id", sizeId);
  if (f.unit === "piece") q = q.eq("stock_unit", "piece").is("pieces_per_box", null);
  else if (f.unit === "box_piece") q = q.eq("stock_unit", "piece").not("pieces_per_box", "is", null);
  else if (f.unit) q = q.eq("stock_unit", f.unit);
  if (f.lowOnly) q = q.eq("is_low_stock", true);
  const term = searchTerm(f.q);
  if (term) q = q.ilike("tile_code_norm", likeContains(term));
  if (cursor && cursor.id) q = q.or(afterCursorFilter(cursor));
  return (unwrap(await q.order("tile_code_norm").order("id").limit(limit)) as unknown as RawProduct[]).map(toProductRow);
}

/** Products for the current filters, 10 at a time (used by ProductFinder). */
export function useProducts(f: ProductFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: inventoryKeys.products(f),
    initialPageParam: null as ProductCursor | null,
    queryFn: ({ pageParam }) => fetchProductPage(f, pageParam),
    getNextPageParam: (last) => last.next,
    enabled,
    staleTime: 30_000,
  });
}

export interface SearchInventoryPageResult {
  rows: ProductRow[];
  totalCount: number;
  nextOffset: number | null;
}

const INVENTORY_SEARCH_PAGE_SIZE = 15;

/**
 * Full server-side search, multi-field filtering (company, tile code, size, godown,
 * available qty, box limit, low stock), and pagination.
 */
export async function fetchSearchInventoryPage(
  f: ProductFilters,
  offset = 0,
  limit = INVENTORY_SEARCH_PAGE_SIZE,
): Promise<SearchInventoryPageResult> {
  const rows = unwrap(
    await getSupabase().rpc("search_inventory_page", {
      p_company_id: f.companyId || undefined,
      p_size_ids: f.sizeIds.length ? f.sizeIds : undefined,
      p_godown_id: f.godownId || undefined,
      p_q: f.q.trim() || undefined,
      p_unit: f.unit || undefined,
      p_low_only: f.lowOnly,
      p_max_boxes: f.maxBoxes ?? undefined,
      p_min_qty: f.minQty ?? undefined,
      p_max_qty: f.maxQty ?? undefined,
      p_stock_state: f.stockState || "all",
      p_status: f.status,
      p_limit: limit,
      p_offset: offset,
    }),
  );
  markSynced(false);
  const mapped: ProductRow[] = rows.map((r) => ({
    id: r.id,
    tileCode: r.tile_code,
    tileCodeNorm: r.tile_code_norm,
    companyId: r.company_id,
    companyName: r.company_name,
    sizeId: r.size_id,
    sizeLabel: r.size_label,
    categoryId: r.category_id,
    categoryName: r.category_name,
    unit: r.stock_unit,
    sqftPerPiece: r.sqft_per_piece === null ? null : Number(r.sqft_per_piece),
    piecesPerBox: r.pieces_per_box,
    sqftPerBox: r.sqft_per_box === null ? null : Number(r.sqft_per_box),
    lowStockThreshold: Number(r.low_stock_threshold),
    totalQty: Number(r.total_qty),
    displayTotal: Number(r.display_total),
    damagedTotal: Number(r.damaged_total),
    isLowStock: Boolean(r.is_low_stock),
    imagePath: r.image_path,
    photoPaths: [],
    active: r.active,
    updatedAt: "",
    godownQty: r.godown_qty === null ? null : Number(r.godown_qty),
    godownDamagedQty: r.godown_damaged_qty === null ? null : Number(r.godown_damaged_qty),
  }));
  const totalCount = rows[0] ? Number(rows[0].total_count) : 0;
  const nextOffset = offset + mapped.length < totalCount ? offset + mapped.length : null;
  return { rows: mapped, totalCount, nextOffset };
}

export function useSearchInventory(f: ProductFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: inventoryKeys.search(f),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchSearchInventoryPage(f, pageParam),
    getNextPageParam: (last) => last.nextOffset,
    enabled,
    staleTime: 30_000,
  });
}

export async function fetchProduct(id: string): Promise<ProductRow | null> {
  const row = unwrap(await getSupabase().from("products").select(PRODUCT_COLUMNS).eq("id", id).maybeSingle());
  return row ? toProductRow(row as unknown as RawProduct) : null;
}

export function useProduct(id: string) {
  return useQuery({ queryKey: inventoryKeys.product(id), queryFn: () => fetchProduct(id) });
}

export interface GodownStock {
  godownId: string;
  godownName: string;
  /** Everything in the godown, display included. */
  qty: number;
  /** Part of `qty` kept out on display: can't be moved or loaded. */
  displayQty: number;
  /** Damaged stock kept apart (not part of qty, can't be loaded). */
  damagedQty: number;
}

/** Stock per godown for one product — loaded only when asked for. */
export async function fetchProductStock(productId: string): Promise<GodownStock[]> {
  const rows = unwrap(
    await getSupabase().from("stock").select("godown_id, qty, display_qty, damaged_qty, godowns(name)").eq("product_id", productId),
  ) as unknown as { godown_id: string; qty: number; display_qty: number; damaged_qty: number | null; godowns: { name: string } | null }[];
  return rows
    .map((r) => ({
      godownId: r.godown_id,
      godownName: r.godowns?.name ?? "",
      qty: Number(r.qty),
      displayQty: Number(r.display_qty),
      damagedQty: Number(r.damaged_qty ?? 0),
    }))
    .sort((a, b) => a.godownName.localeCompare(b.godownName));
}

export function useProductStock(productId: string | null) {
  return useQuery({
    queryKey: inventoryKeys.stock(productId ?? ""),
    queryFn: () => fetchProductStock(productId!),
    enabled: Boolean(productId),
    staleTime: 15_000,
  });
}

// ── Product Received vs Sold Activity & Slip-Linked History (Lazy) ─────────

export interface ProductGodownActivity {
  godownId: string;
  godownName: string;
  currentQty: number;
  displayQty: number;
  damagedQty: number;
  receivedQty: number;
  soldQty: number;
  lastReceivedAt: string | null;
  lastDeductedAt: string | null;
}

export interface ProductStockActivitySummary {
  productId: string;
  currentAvailable: number;
  currentDisplay: number;
  currentDamaged: number;
  totalReceived: number;
  receiptCount: number;
  firstReceivedAt: string | null;
  lastReceivedAt: string | null;
  grossDeducted: number;
  totalReversed: number;
  totalSold: number;
  deductionCount: number;
  lastDeductedAt: string | null;
  netDamagedMoved: number;
  netAdjustment: number;
  byGodown: ProductGodownActivity[];
}

interface RawActivitySummary {
  product_id: string;
  current_available: number;
  current_display: number;
  current_damaged: number;
  total_received: number;
  receipt_count: number;
  first_received_at: string | null;
  last_received_at: string | null;
  gross_deducted: number;
  total_reversed: number;
  total_sold: number;
  deduction_count: number;
  last_deducted_at: string | null;
  net_damaged_moved: number;
  net_adjustment: number;
  by_godown: {
    godown_id: string;
    godown_name: string;
    current_qty: number;
    display_qty: number;
    damaged_qty: number;
    received_qty: number;
    sold_qty: number;
    last_received_at: string | null;
    last_deducted_at: string | null;
  }[];
}

export function useProductStockActivity(productId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["ledger", "product-activity", productId],
    enabled: enabled && Boolean(productId),
    staleTime: 30_000,
    queryFn: async (): Promise<ProductStockActivitySummary> => {
      const raw = unwrap(
        await getSupabase().rpc("product_stock_activity_summary", { p_product_id: productId! }),
      ) as unknown as RawActivitySummary;
      return {
        productId: raw.product_id,
        currentAvailable: Number(raw.current_available ?? 0),
        currentDisplay: Number(raw.current_display ?? 0),
        currentDamaged: Number(raw.current_damaged ?? 0),
        totalReceived: Number(raw.total_received ?? 0),
        receiptCount: Number(raw.receipt_count ?? 0),
        firstReceivedAt: raw.first_received_at,
        lastReceivedAt: raw.last_received_at,
        grossDeducted: Number(raw.gross_deducted ?? 0),
        totalReversed: Number(raw.total_reversed ?? 0),
        totalSold: Number(raw.total_sold ?? 0),
        deductionCount: Number(raw.deduction_count ?? 0),
        lastDeductedAt: raw.last_deducted_at,
        netDamagedMoved: Number(raw.net_damaged_moved ?? 0),
        netAdjustment: Number(raw.net_adjustment ?? 0),
        byGodown: (raw.by_godown ?? []).map((g) => ({
          godownId: g.godown_id,
          godownName: g.godown_name,
          currentQty: Number(g.current_qty ?? 0),
          displayQty: Number(g.display_qty ?? 0),
          damagedQty: Number(g.damaged_qty ?? 0),
          receivedQty: Number(g.received_qty ?? 0),
          soldQty: Number(g.sold_qty ?? 0),
          lastReceivedAt: g.last_received_at,
          lastDeductedAt: g.last_deducted_at,
        })),
      };
    },
  });
}

export type ProductMovementFilter = "all" | "received" | "deducted" | "other";

export interface ProductMovementEntry {
  id: number;
  createdAt: string;
  kind: Database["public"]["Enums"]["movement_kind"];
  qtyChange: number;
  qtyAfter: number;
  unit: StockUnit;
  godownId: string;
  godownName: string;
  note: string | null;
  createdByName: string | null;
  slipId: string | null;
  slipNo: string | null;
  slipStatus: SlipStatus | null;
  customerName: string | null;
  vehicleNo: string | null;
  slipFinalizedAt: string | null;
  slipFinalizedByName: string | null;
}

const MOVEMENT_PAGE_SIZE = 15;

export function useProductStockMovements(
  productId: string | null,
  filter: ProductMovementFilter,
  godownId = "",
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: ["ledger", "product-movements", productId, filter, godownId],
    initialPageParam: null as number | null,
    enabled: enabled && Boolean(productId),
    staleTime: 30_000,
    queryFn: async ({ pageParam }) => {
      const rows = unwrap(
        await getSupabase().rpc("product_stock_movements", {
          p_product_id: productId!,
          p_filter: filter,
          p_godown_id: godownId || undefined,
          p_limit: MOVEMENT_PAGE_SIZE,
          p_before_id: pageParam ?? undefined,
        }),
      );
      const items: ProductMovementEntry[] = rows.map((r) => ({
        id: Number(r.id),
        createdAt: r.created_at,
        kind: r.kind,
        qtyChange: Number(r.qty_change),
        qtyAfter: Number(r.qty_after),
        unit: r.unit,
        godownId: r.godown_id,
        godownName: r.godown_name,
        note: r.note,
        createdByName: r.created_by_name,
        slipId: r.slip_id,
        slipNo: r.slip_no,
        slipStatus: (r.slip_status as SlipStatus | null) ?? null,
        customerName: r.customer_name,
        vehicleNo: r.vehicle_no,
        slipFinalizedAt: r.slip_finalized_at,
        slipFinalizedByName: r.slip_finalized_by_name,
      }));
      const last = items[items.length - 1];
      return {
        items,
        next: items.length === MOVEMENT_PAGE_SIZE && last ? last.id : null,
      };
    },
    getNextPageParam: (last) => last.next,
  });
}
