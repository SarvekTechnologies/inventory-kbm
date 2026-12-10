"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { groupLowStockAlerts, type LowStockAlertItem, type LowStockSizeGroup, type StockUnit } from "@/shared/catalog";

/**
 * Admin dashboard reads: consolidated RPCs so the dashboard loads in 3
 * parallel queries instead of 8+ separate requests.
 */

export interface WaitingSlipSummary {
  id: string;
  slipNo: string;
  createdAt: string;
  hasAttachment: boolean;
  createdByName: string | null;
  lineCount: number;
}

export interface DashboardOverview {
  products: number;
  lowStock: number;
  waitingSlips: number;
  finalizedToday: number;
  pendingDamage: number;
  recentWaitingSlips: WaitingSlipSummary[];
}

interface RawOverview {
  products: number;
  low_stock: number;
  waiting_slips: number;
  finalized_today: number;
  pending_damage: number;
  recent_waiting_slips: {
    id: string;
    slip_no: string;
    created_at: string;
    has_attachment: boolean;
    created_by_name: string | null;
    line_count: number;
  }[];
}

export function useDashboardOverview() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["dashboard", "overview"],
    staleTime: 60_000,
    queryFn: async (): Promise<DashboardOverview> => {
      const raw = unwrap(await getSupabase().rpc("admin_dashboard_overview")) as unknown as RawOverview;
      return {
        products: Number(raw.products ?? 0),
        lowStock: Number(raw.low_stock ?? 0),
        waitingSlips: Number(raw.waiting_slips ?? 0),
        finalizedToday: Number(raw.finalized_today ?? 0),
        pendingDamage: Number(raw.pending_damage ?? 0),
        recentWaitingSlips: (raw.recent_waiting_slips ?? []).map((s) => ({
          id: s.id,
          slipNo: s.slip_no,
          createdAt: s.created_at,
          hasAttachment: Boolean(s.has_attachment),
          createdByName: s.created_by_name ?? null,
          lineCount: Number(s.line_count ?? 0),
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

export function useCompanySummary() {
  return useQuery({
    queryKey: ["dashboard", "company-summary-v2"],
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

export function useLowStockAlerts() {
  return useQuery({
    queryKey: ["dashboard", "low-stock-alerts"],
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
