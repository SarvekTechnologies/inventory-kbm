"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { groupLowStockAlerts, type LowStockAlertItem, type LowStockSizeGroup, type StockUnit } from "@/shared/catalog";
import type { SlipStatus } from "@/shared/slips";

/**
 * Admin dashboard reads: single consolidated aggregation RPC on initial load,
 * with detailed report queries loaded only when the user opens them.
 */

export interface WaitingSlipSummary {
  id: string;
  slipNo: string;
  createdAt: string;
  hasAttachment: boolean;
  createdByName: string | null;
  lineCount: number;
}

export interface DashboardInventoryTotals {
  totalBoxes: number;
  totalLoosePieces: number;
  totalPieces: number;
  totalBags: number;
  displayBoxes: number;
  displayLoosePieces: number;
  displayPieces: number;
  displayBags: number;
  damagedBoxes: number;
  damagedLoosePieces: number;
  damagedPieces: number;
  damagedBags: number;
  physicalBoxes: number;
  physicalLoosePieces: number;
  physicalPieces: number;
  physicalBags: number;
  physicalSqft: number;
}

export interface DashboardGodownSummary {
  godownId: string;
  godownName: string;
  productsCount: number;
  totalBoxes: number;
  totalLoosePieces: number;
  totalPieces: number;
  totalBags: number;
  damagedBoxes: number;
  damagedLoosePieces: number;
  damagedPieces: number;
  damagedBags: number;
  totalSqft: number;
}

export interface DashboardLowStockPreviewItem {
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  totalQty: number;
  lowStockThreshold: number;
}

export interface DashboardRecentReceivedItem {
  id: number;
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  godownName: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  kind: "receipt" | "import";
  qtyChange: number;
  qtyAfter: number;
  createdAt: string;
  createdByName: string | null;
  note: string | null;
}

export interface DashboardRecentDeductionItem {
  id: number;
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  godownName: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  qtyDeducted: number;
  qtyAfter: number;
  slipId: string | null;
  slipNo: string | null;
  customerName: string | null;
  createdAt: string;
  createdByName: string | null;
}

export interface DashboardSummary {
  totalCompanies: number;
  totalGodowns: number;
  products: number;
  lowStock: number;
  waitingSlips: number;
  finalizedToday: number;
  pendingDamage: number;
  inventoryTotals: DashboardInventoryTotals;
  godownSummary: DashboardGodownSummary[];
  recentWaitingSlips: WaitingSlipSummary[];
  topLowStock: DashboardLowStockPreviewItem[];
  recentReceived: DashboardRecentReceivedItem[];
  recentDeductions: DashboardRecentDeductionItem[];
}

export interface DashboardOverview {
  products: number;
  lowStock: number;
  waitingSlips: number;
  finalizedToday: number;
  pendingDamage: number;
  recentWaitingSlips: WaitingSlipSummary[];
}

interface RawSummary {
  total_companies: number;
  total_godowns: number;
  products: number;
  low_stock: number;
  waiting_slips: number;
  finalized_today: number;
  pending_damage: number;
  inventory_totals: {
    total_boxes: number;
    total_loose_pieces: number;
    total_pieces: number;
    total_bags: number;
    display_boxes: number;
    display_loose_pieces: number;
    display_pieces: number;
    display_bags: number;
    damaged_boxes: number;
    damaged_loose_pieces: number;
    damaged_pieces: number;
    damaged_bags: number;
    physical_boxes: number;
    physical_loose_pieces: number;
    physical_pieces: number;
    physical_bags: number;
    physical_sqft: number;
  };
  godown_summary: {
    godown_id: string;
    godown_name: string;
    products_count: number;
    total_boxes: number;
    total_loose_pieces: number;
    total_pieces: number;
    total_bags: number;
    damaged_boxes: number;
    damaged_loose_pieces: number;
    damaged_pieces: number;
    damaged_bags: number;
    total_sqft: number;
  }[];
  recent_waiting_slips: {
    id: string;
    slip_no: string;
    created_at: string;
    has_attachment: boolean;
    created_by_name: string | null;
    line_count: number;
  }[];
  top_low_stock: {
    product_id: string;
    tile_code: string;
    company_name: string;
    size_label: string;
    stock_unit: StockUnit;
    pieces_per_box: number | null;
    total_qty: number;
    low_stock_threshold: number;
  }[];
  recent_received: {
    id: number;
    product_id: string;
    tile_code: string;
    company_name: string;
    size_label: string;
    godown_name: string;
    stock_unit: StockUnit;
    pieces_per_box: number | null;
    kind: "receipt" | "import";
    qty_change: number;
    qty_after: number;
    created_at: string;
    created_by_name: string | null;
    note: string | null;
  }[];
  recent_deductions: {
    id: number;
    product_id: string;
    tile_code: string;
    company_name: string;
    size_label: string;
    godown_name: string;
    stock_unit: StockUnit;
    pieces_per_box: number | null;
    qty_deducted: number;
    qty_after: number;
    slip_id: string | null;
    slip_no: string | null;
    customer_name: string | null;
    created_at: string;
    created_by_name: string | null;
  }[];
}

/** Single-roundtrip aggregated summary for the dashboard front page. */
export function useDashboardSummary() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["dashboard", "summary"],
    staleTime: 60_000,
    queryFn: async (): Promise<DashboardSummary> => {
      const raw = unwrap(await getSupabase().rpc("admin_dashboard_summary")) as unknown as RawSummary;
      const t = raw.inventory_totals ?? {};
      return {
        totalCompanies: Number(raw.total_companies ?? 0),
        totalGodowns: Number(raw.total_godowns ?? 0),
        products: Number(raw.products ?? 0),
        lowStock: Number(raw.low_stock ?? 0),
        waitingSlips: Number(raw.waiting_slips ?? 0),
        finalizedToday: Number(raw.finalized_today ?? 0),
        pendingDamage: Number(raw.pending_damage ?? 0),
        inventoryTotals: {
          totalBoxes: Number(t.total_boxes ?? 0),
          totalLoosePieces: Number(t.total_loose_pieces ?? 0),
          totalPieces: Number(t.total_pieces ?? 0),
          totalBags: Number(t.total_bags ?? 0),
          displayBoxes: Number(t.display_boxes ?? 0),
          displayLoosePieces: Number(t.display_loose_pieces ?? 0),
          displayPieces: Number(t.display_pieces ?? 0),
          displayBags: Number(t.display_bags ?? 0),
          damagedBoxes: Number(t.damaged_boxes ?? 0),
          damagedLoosePieces: Number(t.damaged_loose_pieces ?? 0),
          damagedPieces: Number(t.damaged_pieces ?? 0),
          damagedBags: Number(t.damaged_bags ?? 0),
          physicalBoxes: Number(t.physical_boxes ?? 0),
          physicalLoosePieces: Number(t.physical_loose_pieces ?? 0),
          physicalPieces: Number(t.physical_pieces ?? 0),
          physicalBags: Number(t.physical_bags ?? 0),
          physicalSqft: Number(t.physical_sqft ?? 0),
        },
        godownSummary: (raw.godown_summary ?? []).map((g) => ({
          godownId: g.godown_id,
          godownName: g.godown_name,
          productsCount: Number(g.products_count ?? 0),
          totalBoxes: Number(g.total_boxes ?? 0),
          totalLoosePieces: Number(g.total_loose_pieces ?? 0),
          totalPieces: Number(g.total_pieces ?? 0),
          totalBags: Number(g.total_bags ?? 0),
          damagedBoxes: Number(g.damaged_boxes ?? 0),
          damagedLoosePieces: Number(g.damaged_loose_pieces ?? 0),
          damagedPieces: Number(g.damaged_pieces ?? 0),
          damagedBags: Number(g.damaged_bags ?? 0),
          totalSqft: Number(g.total_sqft ?? 0),
        })),
        recentWaitingSlips: (raw.recent_waiting_slips ?? []).map((s) => ({
          id: s.id,
          slipNo: s.slip_no,
          createdAt: s.created_at,
          hasAttachment: Boolean(s.has_attachment),
          createdByName: s.created_by_name ?? null,
          lineCount: Number(s.line_count ?? 0),
        })),
        topLowStock: (raw.top_low_stock ?? []).map((l) => ({
          productId: l.product_id,
          tileCode: l.tile_code,
          companyName: l.company_name,
          sizeLabel: l.size_label,
          unit: l.stock_unit,
          piecesPerBox: l.pieces_per_box,
          totalQty: Number(l.total_qty ?? 0),
          lowStockThreshold: Number(l.low_stock_threshold ?? 0),
        })),
        recentReceived: (raw.recent_received ?? []).map((r) => ({
          id: Number(r.id),
          productId: r.product_id,
          tileCode: r.tile_code,
          companyName: r.company_name,
          sizeLabel: r.size_label,
          godownName: r.godown_name,
          unit: r.stock_unit,
          piecesPerBox: r.pieces_per_box,
          kind: r.kind,
          qtyChange: Number(r.qty_change),
          qtyAfter: Number(r.qty_after),
          createdAt: r.created_at,
          createdByName: r.created_by_name ?? null,
          note: r.note ?? null,
        })),
        recentDeductions: (raw.recent_deductions ?? []).map((d) => ({
          id: Number(d.id),
          productId: d.product_id,
          tileCode: d.tile_code,
          companyName: d.company_name,
          sizeLabel: d.size_label,
          godownName: d.godown_name,
          unit: d.stock_unit,
          piecesPerBox: d.pieces_per_box,
          qtyDeducted: Number(d.qty_deducted),
          qtyAfter: Number(d.qty_after),
          slipId: d.slip_id ?? null,
          slipNo: d.slip_no ?? null,
          customerName: d.customer_name ?? null,
          createdAt: d.created_at,
          createdByName: d.created_by_name ?? null,
        })),
      };
    },
  });

  // Share badge counts with SideNav queries so opening the dashboard doesn't trigger duplicate counts.
  useEffect(() => {
    if (!query.data) return;
    qc.setQueryData(["slips", "pending-count"], query.data.waitingSlips);
    qc.setQueryData(["damage", "pending-count"], query.data.pendingDamage);
  }, [query.data, qc]);

  return query;
}

export interface CompanySummary {
  companyId: string;
  companyName: string;
  products: number;
  lowStock: number;
  /** Full boxes (Box only + Box + Piece converted per product) and loose remainder pieces. */
  totalBoxes: number;
  totalLoosePieces: number;
  displayBoxes: number;
  displayLoosePieces: number;
  damagedBoxes: number;
  damagedLoosePieces: number;
  physicalBoxes: number;
  physicalLoosePieces: number;
  /** Piece-only products (no pieces_per_box). */
  totalPieces: number;
  displayPieces: number;
  damagedPieces: number;
  physicalPieces: number;
  /** Bag-only products. */
  totalBags: number;
  displayBags: number;
  damagedBags: number;
  physicalBags: number;
  /** Area of all stock, from each product's box size (information only). */
  physicalSqft: number;
}

export function useCompanySummary(enabled = true) {
  return useQuery({
    queryKey: ["dashboard", "company-summary-v2"],
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<CompanySummary[]> =>
      unwrap(await getSupabase().rpc("company_stock_summary_v2")).map((r) => ({
        companyId: r.company_id,
        companyName: r.company_name,
        products: Number(r.products),
        lowStock: Number(r.low_stock),
        totalBoxes: Number(r.total_boxes),
        totalLoosePieces: Number(r.total_loose_pieces),
        displayBoxes: Number(r.display_boxes),
        displayLoosePieces: Number(r.display_loose_pieces),
        damagedBoxes: Number(r.damaged_boxes),
        damagedLoosePieces: Number(r.damaged_loose_pieces),
        physicalBoxes: Number(r.physical_boxes),
        physicalLoosePieces: Number(r.physical_loose_pieces),
        totalPieces: Number(r.total_pieces),
        displayPieces: Number(r.display_pieces),
        damagedPieces: Number(r.damaged_pieces),
        physicalPieces: Number(r.physical_pieces),
        totalBags: Number(r.total_bags),
        displayBags: Number(r.display_bags),
        damagedBags: Number(r.damaged_bags),
        physicalBags: Number(r.physical_bags),
        physicalSqft: Number(r.physical_sqft),
      })),
  });
}

export interface LowStockAlertsResult {
  items: LowStockAlertItem[];
  groups: LowStockSizeGroup[];
}

export function useLowStockAlerts(enabled = true) {
  return useQuery({
    queryKey: ["dashboard", "low-stock-alerts"],
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<LowStockAlertsResult> => {
      const rows = unwrap(await getSupabase().rpc("low_stock_alerts"));
      const items: LowStockAlertItem[] = rows.map((r) => ({
        productId: r.product_id,
        tileCode: r.tile_code,
        sizeId: r.size_id,
        sizeLabel: r.size_label,
        companyId: r.company_id,
        companyName: r.company_name,
        unit: r.stock_unit as StockUnit,
        piecesPerBox: r.pieces_per_box,
        totalQty: Number(r.total_qty),
        lowStockThreshold: Number(r.low_stock_threshold),
      }));
      return { items, groups: groupLowStockAlerts(items) };
    },
  });
}

// ── Today's Loading Slips & Admin Finalization History ───────────────────

export interface TodaySlipLine {
  lineNo: number;
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  godownId: string;
  godownName: string;
  stockUnit: StockUnit;
  piecesPerBox: number | null;
  qty: number;
  unit: StockUnit;
  qtyStockUnit: number | null;
}

export interface TodaySlipRecord {
  id: string;
  slipNo: string;
  status: SlipStatus;
  source: "manual" | "upload";
  customerName: string | null;
  vehicleNo: string | null;
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
  finalizedAt: string | null;
  finalizedBy: string | null;
  finalizedByName: string | null;
  hasAttachment: boolean;
  lines: TodaySlipLine[];
}

export interface AdminFinalizationActivity {
  adminId: string | null;
  adminName: string;
  slipsFinalized: number;
  boxesFinalized: number;
  loosePcsFinalized: number;
  bagsFinalized: number;
  lastFinalizedAt: string | null;
}

export interface TodaySlipsSummary {
  istDate: string;
  createdToday: number;
  finalizedToday: number;
  pendingSlips: number;
  waitingSlips: number;
  boxesLoadedToday: number;
  loosePcsLoadedToday: number;
  bagsLoadedToday: number;
  singlePcsLoadedToday: number;
  boxesFinalizedToday: number;
  loosePcsFinalizedToday: number;
  bagsFinalizedToday: number;
  singlePcsFinalizedToday: number;
  adminActivity: AdminFinalizationActivity[];
  todaySlips: TodaySlipRecord[];
}

interface RawTodaySlipSummary {
  ist_date: string;
  created_today: number;
  finalized_today: number;
  pending_slips: number;
  waiting_slips: number;
  boxes_loaded_today: number;
  loose_pcs_loaded_today: number;
  bags_loaded_today: number;
  single_pcs_loaded_today: number;
  boxes_finalized_today: number;
  loose_pcs_finalized_today: number;
  bags_finalized_today: number;
  single_pcs_finalized_today: number;
  admin_activity: {
    admin_id: string | null;
    admin_name: string;
    slips_finalized: number;
    boxes_finalized: number;
    loose_pcs_finalized: number;
    bags_finalized: number;
    last_finalized_at: string | null;
  }[];
  today_slips: {
    id: string;
    slip_no: string;
    status: SlipStatus;
    source: "manual" | "upload";
    customer_name: string | null;
    vehicle_no: string | null;
    created_at: string;
    created_by: string | null;
    created_by_name: string | null;
    finalized_at: string | null;
    finalized_by: string | null;
    finalized_by_name: string | null;
    has_attachment: boolean;
    lines: {
      line_no: number;
      product_id: string;
      tile_code: string;
      company_name: string;
      size_label: string;
      godown_id: string;
      godown_name: string;
      stock_unit: StockUnit;
      pieces_per_box: number | null;
      qty: number;
      unit: StockUnit;
      qty_stock_unit: number | null;
    }[];
  }[];
}

export function useTodaySlipsSummary(enabled = true) {
  return useQuery({
    queryKey: ["dashboard", "today-slips-summary"],
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<TodaySlipsSummary> => {
      const raw = unwrap(await getSupabase().rpc("today_slips_summary")) as unknown as RawTodaySlipSummary;
      return {
        istDate: raw.ist_date,
        createdToday: Number(raw.created_today ?? 0),
        finalizedToday: Number(raw.finalized_today ?? 0),
        pendingSlips: Number(raw.pending_slips ?? 0),
        waitingSlips: Number(raw.waiting_slips ?? 0),
        boxesLoadedToday: Number(raw.boxes_loaded_today ?? 0),
        loosePcsLoadedToday: Number(raw.loose_pcs_loaded_today ?? 0),
        bagsLoadedToday: Number(raw.bags_loaded_today ?? 0),
        singlePcsLoadedToday: Number(raw.single_pcs_loaded_today ?? 0),
        boxesFinalizedToday: Number(raw.boxes_finalized_today ?? 0),
        loosePcsFinalizedToday: Number(raw.loose_pcs_finalized_today ?? 0),
        bagsFinalizedToday: Number(raw.bags_finalized_today ?? 0),
        singlePcsFinalizedToday: Number(raw.single_pcs_finalized_today ?? 0),
        adminActivity: (raw.admin_activity ?? []).map((a) => ({
          adminId: a.admin_id,
          adminName: a.admin_name,
          slipsFinalized: Number(a.slips_finalized ?? 0),
          boxesFinalized: Number(a.boxes_finalized ?? 0),
          loosePcsFinalized: Number(a.loose_pcs_finalized ?? 0),
          bagsFinalized: Number(a.bags_finalized ?? 0),
          lastFinalizedAt: a.last_finalized_at,
        })),
        todaySlips: (raw.today_slips ?? []).map((s) => ({
          id: s.id,
          slipNo: s.slip_no,
          status: s.status,
          source: s.source,
          customerName: s.customer_name,
          vehicleNo: s.vehicle_no,
          createdAt: s.created_at,
          createdBy: s.created_by,
          createdByName: s.created_by_name,
          finalizedAt: s.finalized_at,
          finalizedBy: s.finalized_by,
          finalizedByName: s.finalized_by_name,
          hasAttachment: Boolean(s.has_attachment),
          lines: (s.lines ?? []).map((l) => ({
            lineNo: Number(l.line_no),
            productId: l.product_id,
            tileCode: l.tile_code,
            companyName: l.company_name,
            sizeLabel: l.size_label,
            godownId: l.godown_id,
            godownName: l.godown_name,
            stockUnit: l.stock_unit,
            piecesPerBox: l.pieces_per_box,
            qty: Number(l.qty),
            unit: l.unit,
            qtyStockUnit: l.qty_stock_unit === null ? null : Number(l.qty_stock_unit),
          })),
        })),
      };
    },
  });
}

export interface FinalizationHistoryFilters {
  fromDate: string;
  toDate: string;
  status: "all" | "finalized" | "pending" | "reversed";
  adminId: string;
  staffId: string;
  godownId: string;
  slipQ: string;
  productQ: string;
}

export interface FinalizationHistoryRow {
  slipId: string;
  slipNo: string;
  status: SlipStatus;
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
  finalizedAt: string | null;
  finalizedBy: string | null;
  finalizedByName: string | null;
  lineNo: number | null;
  productId: string | null;
  tileCode: string | null;
  companyName: string | null;
  sizeLabel: string | null;
  stockUnit: StockUnit | null;
  piecesPerBox: number | null;
  godownId: string | null;
  godownName: string | null;
  qty: number | null;
  unit: StockUnit | null;
  qtyStockUnit: number | null;
  deductedQty: number | null;
  qtyAfter: number | null;
  hasAttachment: boolean;
}

export function useSlipFinalizationHistory(f: FinalizationHistoryFilters, enabled = true) {
  return useQuery({
    queryKey: ["dashboard", "finalization-history", f],
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<FinalizationHistoryRow[]> => {
      const rows = unwrap(
        await getSupabase().rpc("slip_finalization_history", {
          p_from_date: f.fromDate || undefined,
          p_to_date: f.toDate || undefined,
          p_status: f.status,
          p_admin_id: f.adminId || undefined,
          p_staff_id: f.staffId || undefined,
          p_godown_id: f.godownId || undefined,
          p_slip_q: f.slipQ.trim() || undefined,
          p_product_q: f.productQ.trim() || undefined,
          p_limit: 200,
        }),
      );
      return rows.map((r) => ({
        slipId: r.slip_id,
        slipNo: r.slip_no,
        status: r.status as SlipStatus,
        createdAt: r.created_at,
        createdBy: r.created_by,
        createdByName: r.created_by_name,
        finalizedAt: r.finalized_at,
        finalizedBy: r.finalized_by,
        finalizedByName: r.finalized_by_name,
        lineNo: r.line_no,
        productId: r.product_id,
        tileCode: r.tile_code,
        companyName: r.company_name,
        sizeLabel: r.size_label,
        stockUnit: (r.stock_unit as StockUnit | null) ?? null,
        piecesPerBox: r.pieces_per_box,
        godownId: r.godown_id,
        godownName: r.godown_name,
        qty: r.qty === null ? null : Number(r.qty),
        unit: (r.unit as StockUnit | null) ?? null,
        qtyStockUnit: r.qty_stock_unit === null ? null : Number(r.qty_stock_unit),
        deductedQty: r.deducted_qty === null ? null : Number(r.deducted_qty),
        qtyAfter: r.qty_after === null ? null : Number(r.qty_after),
        hasAttachment: Boolean(r.has_attachment),
      }));
    },
  });
}

export interface ProfileEntry {
  id: string;
  fullName: string;
  role: "admin" | "staff";
  active: boolean;
}

export function useProfileDirectory(enabled = true) {
  return useQuery({
    queryKey: ["dashboard", "profile-directory"],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<ProfileEntry[]> => {
      const rows = unwrap(
        await getSupabase().from("profiles").select("id, full_name, role, active").order("full_name"),
      );
      return rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        role: r.role,
        active: r.active,
      }));
    },
  });
}
