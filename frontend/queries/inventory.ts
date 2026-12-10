"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { markSynced } from "@/frontend/lib/sync-status";
import {
  afterCursorFilter,
  likeContains,
  PRODUCTS_PAGE_SIZE,
  searchTerm,
  type ProductCursor,
  type ProductFilters,
  type StockUnit,
} from "@/shared/catalog";

/**
 * Company-first inventory reads.
 *  - products: 10 per page, sorted by tile code, "Load more" uses a keyset
 *    cursor (tile_code_norm, id) — fast at any depth, no OFFSET scans;
 *  - per-godown stock is read only when a product is opened.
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
  /** Stock out in display areas. Physical stock = totalQty + displayTotal. */
  displayTotal: number;
  /** Damaged stock kept apart in the godowns. Physical = totalQty + displayTotal + damagedTotal. */
  damagedTotal: number;
  isLowStock: boolean;
  imagePath: string | null;
  /** Extra photos (imagePath is the main one). */
  photoPaths: string[];
  active: boolean;
  updatedAt: string;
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
  product: (id: string) => ["inventory", "product", id] as const,
  stock: (productId: string) => ["inventory", "stock", productId] as const,
};

export interface ProductPage {
  rows: ProductRow[];
  next: ProductCursor | null;
}

/**
 * One page of products. With one size (or none) this is a single keyset
 * query. With several sizes, each size is read in turn (in the picked order)
 * and the page is filled from the next size when one runs out, so results
 * stay grouped by size and never interleave; the cursor remembers the size.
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
    // Fetch remaining selected sizes in parallel instead of sequentially.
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

/** Products for the current filters, 10 at a time. */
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
