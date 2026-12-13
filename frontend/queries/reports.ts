"use client";

import { useQuery } from "@tanstack/react-query";
import { unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import type { StockUnit } from "@/shared/catalog";

export type GodownReportSort = "godown" | "company" | "size" | "qty_asc" | "qty_desc";

export interface GodownReportFilters {
  godownId: string;
  companyId: string;
  sizeIds: string[];
  q: string;
  unit: string;
  lowOnly: boolean;
  maxBoxes: number | null;
  minQty: number | null;
  maxQty: number | null;
  includeZero: boolean;
  sort: GodownReportSort;
}

export const EMPTY_GODOWN_REPORT_FILTERS: GodownReportFilters = {
  godownId: "",
  companyId: "",
  sizeIds: [],
  q: "",
  unit: "",
  lowOnly: false,
  maxBoxes: null,
  minQty: null,
  maxQty: null,
  includeZero: false,
  sort: "godown",
};

export interface GodownSummaryTotals {
  godownCount: number;
  companyCount: number;
  sizeCount: number;
  itemCount: number;
  totalBoxes: number;
  totalLoosePieces: number;
  totalPieces: number;
  totalAllPieces: number;
  totalBags: number;
  damagedBoxes: number;
  damagedLoosePieces: number;
  damagedPieces: number;
  damagedBags: number;
  totalSqft: number;
}

export interface GodownStockBucket {
  godownId: string;
  godownName: string;
  godownAddress: string | null;
  itemCount: number;
  lowStockCount: number;
  totalBoxes: number;
  totalLoosePieces: number;
  totalPieces: number;
  totalAllPieces: number;
  totalBags: number;
  damagedBoxes: number;
  damagedLoosePieces: number;
  damagedPieces: number;
  damagedBags: number;
  totalSqft: number;
}

export interface GodownCompanySubtotal {
  godownId: string;
  godownName: string;
  companyId: string;
  companyName: string;
  itemCount: number;
  totalBoxes: number;
  totalLoosePieces: number;
  totalPieces: number;
  totalAllPieces: number;
  totalBags: number;
  totalSqft: number;
}

export interface GodownSizeSubtotal {
  godownId: string;
  godownName: string;
  sizeId: string;
  sizeLabel: string;
  itemCount: number;
  totalBoxes: number;
  totalLoosePieces: number;
  totalPieces: number;
  totalAllPieces: number;
  totalBags: number;
  totalSqft: number;
}

export interface GodownStockSummaryData {
  grandTotal: GodownSummaryTotals;
  byGodown: GodownStockBucket[];
  byCompany: GodownCompanySubtotal[];
  bySize: GodownSizeSubtotal[];
}

interface RawGodownSummary {
  grand_total: {
    godown_count: number;
    company_count: number;
    size_count: number;
    item_count: number;
    total_boxes: number;
    total_loose_pieces: number;
    total_pieces: number;
    total_all_pieces: number;
    total_bags: number;
    damaged_boxes: number;
    damaged_loose_pieces: number;
    damaged_pieces: number;
    damaged_bags: number;
    total_sqft: number;
  };
  by_godown: {
    godown_id: string;
    godown_name: string;
    godown_address: string | null;
    item_count: number;
    low_stock_count: number;
    total_boxes: number;
    total_loose_pieces: number;
    total_pieces: number;
    total_all_pieces: number;
    total_bags: number;
    damaged_boxes: number;
    damaged_loose_pieces: number;
    damaged_pieces: number;
    damaged_bags: number;
    total_sqft: number;
  }[];
  by_company: {
    godown_id: string;
    godown_name: string;
    company_id: string;
    company_name: string;
    item_count: number;
    total_boxes: number;
    total_loose_pieces: number;
    total_pieces: number;
    total_all_pieces: number;
    total_bags: number;
    total_sqft: number;
  }[];
  by_size: {
    godown_id: string;
    godown_name: string;
    size_id: string;
    size_label: string;
    item_count: number;
    total_boxes: number;
    total_loose_pieces: number;
    total_pieces: number;
    total_all_pieces: number;
    total_bags: number;
    total_sqft: number;
  }[];
}

export interface GodownInventoryRow {
  godownId: string | null;
  godownName: string;
  companyId: string;
  companyName: string;
  sizeId: string;
  sizeLabel: string;
  productId: string;
  tileCode: string;
  categoryName: string | null;
  unit: StockUnit;
  piecesPerBox: number | null;
  sqftPerBox: number | null;
  sqftPerPiece: number | null;
  qty: number;
  displayQty: number;
  availableQty: number;
  damagedQty: number;
  productTotalQty: number;
  productDisplayTotal: number;
  productDamagedTotal: number;
  lowStockThreshold: number;
  isLowStock: boolean;
  boxes: number | null;
  loosePieces: number | null;
  totalPieces: number | null;
  bags: number | null;
  sqft: number;
}

export async function fetchGodownInventoryPage(
  f: GodownReportFilters,
  offset: number,
  limit: number,
): Promise<{ rows: GodownInventoryRow[]; totalCount: number }> {
  const rows = unwrap(
    await getSupabase().rpc("godown_inventory_report", {
      p_godown_id: f.godownId || undefined,
      p_company_id: f.companyId || undefined,
      p_size_ids: f.sizeIds.length ? f.sizeIds : undefined,
      p_q: f.q.trim() || undefined,
      p_unit: f.unit || undefined,
      p_low_only: f.lowOnly,
      p_max_boxes: f.maxBoxes ?? undefined,
      p_min_qty: f.minQty ?? undefined,
      p_max_qty: f.maxQty ?? undefined,
      p_include_zero: f.includeZero,
      p_sort: f.sort,
      p_limit: limit,
      p_offset: offset,
    }),
  );

  const totalCount = rows[0] ? Number(rows[0].total_count) : 0;
  return {
    totalCount,
    rows: rows.map((r) => ({
      godownId: r.godown_id,
      godownName: r.godown_name,
      companyId: r.company_id,
      companyName: r.company_name,
      sizeId: r.size_id,
      sizeLabel: r.size_label,
      productId: r.product_id,
      tileCode: r.tile_code,
      categoryName: r.category_name,
      unit: r.stock_unit,
      piecesPerBox: r.pieces_per_box,
      sqftPerBox: r.sqft_per_box === null ? null : Number(r.sqft_per_box),
      sqftPerPiece: r.sqft_per_piece === null ? null : Number(r.sqft_per_piece),
      qty: Number(r.qty),
      displayQty: Number(r.display_qty),
      availableQty: Number(r.available_qty),
      damagedQty: Number(r.damaged_qty),
      productTotalQty: Number(r.product_total_qty),
      productDisplayTotal: Number(r.product_display_total),
      productDamagedTotal: Number(r.product_damaged_total),
      lowStockThreshold: Number(r.low_stock_threshold),
      isLowStock: Boolean(r.is_low_stock),
      boxes: r.boxes === null ? null : Number(r.boxes),
      loosePieces: r.loose_pieces === null ? null : Number(r.loose_pieces),
      totalPieces: r.total_pieces === null ? null : Number(r.total_pieces),
      bags: r.bags === null ? null : Number(r.bags),
      sqft: Number(r.sqft ?? 0),
    })),
  };
}

export function useGodownStockSummary(f: GodownReportFilters, enabled = true) {
  return useQuery({
    queryKey: ["reports", "godown-summary", f],
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<GodownStockSummaryData> => {
      const raw = unwrap(
        await getSupabase().rpc("godown_stock_summary", {
          p_godown_id: f.godownId || undefined,
          p_company_id: f.companyId || undefined,
          p_size_ids: f.sizeIds.length ? f.sizeIds : undefined,
          p_q: f.q.trim() || undefined,
          p_unit: f.unit || undefined,
          p_low_only: f.lowOnly,
          p_max_boxes: f.maxBoxes ?? undefined,
          p_min_qty: f.minQty ?? undefined,
          p_max_qty: f.maxQty ?? undefined,
          p_include_zero: f.includeZero,
        }),
      ) as unknown as RawGodownSummary;

      const gt = raw.grand_total ?? {};
      return {
        grandTotal: {
          godownCount: Number(gt.godown_count ?? 0),
          companyCount: Number(gt.company_count ?? 0),
          sizeCount: Number(gt.size_count ?? 0),
          itemCount: Number(gt.item_count ?? 0),
          totalBoxes: Number(gt.total_boxes ?? 0),
          totalLoosePieces: Number(gt.total_loose_pieces ?? 0),
          totalPieces: Number(gt.total_pieces ?? 0),
          totalAllPieces: Number(gt.total_all_pieces ?? 0),
          totalBags: Number(gt.total_bags ?? 0),
          damagedBoxes: Number(gt.damaged_boxes ?? 0),
          damagedLoosePieces: Number(gt.damaged_loose_pieces ?? 0),
          damagedPieces: Number(gt.damaged_pieces ?? 0),
          damagedBags: Number(gt.damaged_bags ?? 0),
          totalSqft: Number(gt.total_sqft ?? 0),
        },
        byGodown: (raw.by_godown ?? []).map((g) => ({
          godownId: g.godown_id,
          godownName: g.godown_name,
          godownAddress: g.godown_address,
          itemCount: Number(g.item_count ?? 0),
          lowStockCount: Number(g.low_stock_count ?? 0),
          totalBoxes: Number(g.total_boxes ?? 0),
          totalLoosePieces: Number(g.total_loose_pieces ?? 0),
          totalPieces: Number(g.total_pieces ?? 0),
          totalAllPieces: Number(g.total_all_pieces ?? 0),
          totalBags: Number(g.total_bags ?? 0),
          damagedBoxes: Number(g.damaged_boxes ?? 0),
          damagedLoosePieces: Number(g.damaged_loose_pieces ?? 0),
          damagedPieces: Number(g.damaged_pieces ?? 0),
          damagedBags: Number(g.damaged_bags ?? 0),
          totalSqft: Number(g.total_sqft ?? 0),
        })),
        byCompany: (raw.by_company ?? []).map((c) => ({
          godownId: c.godown_id,
          godownName: c.godown_name,
          companyId: c.company_id,
          companyName: c.company_name,
          itemCount: Number(c.item_count ?? 0),
          totalBoxes: Number(c.total_boxes ?? 0),
          totalLoosePieces: Number(c.total_loose_pieces ?? 0),
          totalPieces: Number(c.total_pieces ?? 0),
          totalAllPieces: Number(c.total_all_pieces ?? 0),
          totalBags: Number(c.total_bags ?? 0),
          totalSqft: Number(c.total_sqft ?? 0),
        })),
        bySize: (raw.by_size ?? []).map((s) => ({
          godownId: s.godown_id,
          godownName: s.godown_name,
          sizeId: s.size_id,
          sizeLabel: s.size_label,
          itemCount: Number(s.item_count ?? 0),
          totalBoxes: Number(s.total_boxes ?? 0),
          totalLoosePieces: Number(s.total_loose_pieces ?? 0),
          totalPieces: Number(s.total_pieces ?? 0),
          totalAllPieces: Number(s.total_all_pieces ?? 0),
          totalBags: Number(s.total_bags ?? 0),
          totalSqft: Number(s.total_sqft ?? 0),
        })),
      };
    },
  });
}

export function useGodownInventoryReport(
  f: GodownReportFilters,
  page: number,
  pageSize = 25,
  enabled = true,
) {
  return useQuery({
    queryKey: ["reports", "godown-items", f, page, pageSize],
    enabled,
    staleTime: 30_000,
    queryFn: () => fetchGodownInventoryPage(f, page * pageSize, pageSize),
  });
}

// ── Low-Stock Report ─────────────────────────────────────────────────────

export interface LowStockReportFilters {
  thresholdMode: "boxes" | "product";
  maxBoxes: number;
  scope: "godown" | "product";
  godownId: string;
  companyId: string;
  sizeIds: string[];
  q: string;
  includeZero: boolean;
  includeNonBox: boolean;
}

export const DEFAULT_LOW_STOCK_FILTERS: LowStockReportFilters = {
  thresholdMode: "boxes",
  maxBoxes: 40,
  scope: "godown",
  godownId: "",
  companyId: "",
  sizeIds: [],
  q: "",
  includeZero: true,
  includeNonBox: false,
};

export interface LowStockReportRow {
  productId: string;
  tileCode: string;
  companyId: string;
  companyName: string;
  sizeId: string;
  sizeLabel: string;
  godownId: string | null;
  godownName: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  availableQty: number;
  availableBoxes: number | null;
  availableLoosePieces: number | null;
  availablePieces: number | null;
  availableBags: number | null;
  lowStockThreshold: number;
  effectiveThresholdBoxes: number | null;
  godownBreakdown: string;
}

export async function fetchLowStockReportPage(
  f: LowStockReportFilters,
  offset: number,
  limit: number,
): Promise<{ rows: LowStockReportRow[]; totalCount: number }> {
  const rows = unwrap(
    await getSupabase().rpc("low_stock_report", {
      p_threshold_mode: f.thresholdMode,
      p_max_boxes: f.maxBoxes,
      p_scope: f.scope,
      p_godown_id: f.godownId || undefined,
      p_company_id: f.companyId || undefined,
      p_size_ids: f.sizeIds.length ? f.sizeIds : undefined,
      p_q: f.q.trim() || undefined,
      p_include_zero: f.includeZero,
      p_include_non_box: f.includeNonBox,
      p_limit: limit,
      p_offset: offset,
    }),
  );

  const totalCount = rows[0] ? Number(rows[0].total_count) : 0;
  return {
    totalCount,
    rows: rows.map((r) => ({
      productId: r.product_id,
      tileCode: r.tile_code,
      companyId: r.company_id,
      companyName: r.company_name,
      sizeId: r.size_id,
      sizeLabel: r.size_label,
      godownId: r.godown_id,
      godownName: r.godown_name,
      unit: r.stock_unit,
      piecesPerBox: r.pieces_per_box,
      availableQty: Number(r.available_qty),
      availableBoxes: r.available_boxes === null ? null : Number(r.available_boxes),
      availableLoosePieces: r.available_loose_pieces === null ? null : Number(r.available_loose_pieces),
      availablePieces: r.available_pieces === null ? null : Number(r.available_pieces),
      availableBags: r.available_bags === null ? null : Number(r.available_bags),
      lowStockThreshold: Number(r.low_stock_threshold),
      effectiveThresholdBoxes: r.effective_threshold_boxes === null ? null : Number(r.effective_threshold_boxes),
      godownBreakdown: r.godown_breakdown,
    })),
  };
}

export function useLowStockReport(
  f: LowStockReportFilters,
  page: number,
  pageSize = 25,
  enabled = true,
) {
  return useQuery({
    queryKey: ["reports", "low-stock", f, page, pageSize],
    enabled,
    staleTime: 30_000,
    queryFn: () => fetchLowStockReportPage(f, page * pageSize, pageSize),
  });
}
