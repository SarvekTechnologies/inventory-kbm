"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertOnline, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { inventoryKeys } from "@/frontend/queries/inventory";
import { uploadSlipFile } from "@/frontend/queries/slips";
import { fetchNames } from "@/frontend/queries/stock";
import { retentionCutoffIso, type StockUnit } from "@/shared/catalog";
import { BUCKETS } from "@/shared/supabase-config";

/**
 * Damage reports. Staff (or an admin) report damaged stock with photos; an
 * admin approves, which moves it out of good stock into a separate damaged
 * count for that godown. Later an admin writes it off or marks it repaired.
 * All stock changes happen inside the database functions.
 */

export type DamageStatus = "pending" | "approved" | "rejected" | "cancelled";

export const DAMAGE_STATUS_LABEL: Record<DamageStatus, string> = {
  pending: "Waiting for admin",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Withdrawn",
};
export const DAMAGE_STATUS_TONE: Record<DamageStatus, "info" | "success" | "danger" | "neutral"> = {
  pending: "info",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
};

interface TileInfo {
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  imagePath: string | null;
}

export interface DamageReport extends TileInfo {
  id: number;
  reportNo: string;
  status: DamageStatus;
  godownId: string;
  godownName: string;
  qty: number;
  reason: string;
  photoPaths: string[];
  reportedBy: string | null;
  reportedByName: string | null;
  createdAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  version: number;
}

const TILE = "products(tile_code, stock_unit, pieces_per_box, image_path, companies(name), sizes(label))";
type RawTile = {
  tile_code: string;
  stock_unit: StockUnit;
  pieces_per_box: number | null;
  image_path: string | null;
  companies: { name: string } | null;
  sizes: { label: string } | null;
} | null;

function tile(productId: string, p: RawTile): TileInfo {
  return {
    productId,
    tileCode: p?.tile_code ?? "",
    companyName: p?.companies?.name ?? "",
    sizeLabel: p?.sizes?.label ?? "",
    unit: p?.stock_unit ?? "piece",
    piecesPerBox: p?.pieces_per_box ?? null,
    imagePath: p?.image_path ?? null,
  };
}

export const damageKeys = {
  all: ["damage"] as const,
  reports: (f: { status: string; godownId: string }) => ["damage", "reports", f] as const,
  stock: (godownId: string) => ["damage", "stock", godownId] as const,
  resolutions: (godownId: string) => ["damage", "resolutions", godownId] as const,
  pendingCount: ["damage", "pending-count"] as const,
};

/** Reports, newest first. Staff only ever receive their own (RLS). */
export function useDamageReports(f: { status: DamageStatus | "all"; godownId: string }) {
  return useQuery({
    queryKey: damageKeys.reports(f),
    queryFn: async (): Promise<DamageReport[]> => {
      let q = getSupabase()
        .from("damage_reports")
        .select(`id, report_no, status, product_id, godown_id, qty, reason, photo_paths, reported_by, created_at, decided_by, decided_at, decision_note, version, ${TILE}, godowns(name)`)
        .order("created_at", { ascending: false })
        .limit(100);
      if (f.status !== "all") {
        q = q.eq("status", f.status);
        if (f.status !== "pending") q = q.gte("created_at", retentionCutoffIso());
      } else {
        q = q.or(`status.eq.pending,created_at.gte.${retentionCutoffIso()}`);
      }
      if (f.godownId) q = q.eq("godown_id", f.godownId);
      const rows = unwrap(await q) as unknown as {
        id: number;
        report_no: string;
        status: DamageStatus;
        product_id: string;
        godown_id: string;
        qty: number;
        reason: string;
        photo_paths: string[] | null;
        reported_by: string | null;
        created_at: string;
        decided_by: string | null;
        decided_at: string | null;
        decision_note: string | null;
        version: number;
        products: RawTile;
        godowns: { name: string } | null;
      }[];
      const names = await fetchNames(rows.flatMap((r) => [r.reported_by, r.decided_by])).catch(() => new Map<string, string>());
      return rows.map((r) => ({
        ...tile(r.product_id, r.products),
        id: r.id,
        reportNo: r.report_no,
        status: r.status,
        godownId: r.godown_id,
        godownName: r.godowns?.name ?? "",
        qty: Number(r.qty),
        reason: r.reason,
        photoPaths: r.photo_paths ?? [],
        reportedBy: r.reported_by,
        reportedByName: r.reported_by ? (names.get(r.reported_by) ?? null) : null,
        createdAt: r.created_at,
        decidedByName: r.decided_by ? (names.get(r.decided_by) ?? null) : null,
        decidedAt: r.decided_at,
        decisionNote: r.decision_note,
        version: r.version,
      }));
    },
  });
}

/** Number of reports waiting for an admin (dashboard and menu). */
export function usePendingDamageCount(enabled = true) {
  return useQuery({
    queryKey: damageKeys.pendingCount,
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const { count, error } = await getSupabase().from("damage_reports").select("id", { count: "exact", head: true }).eq("status", "pending");
      if (error) throw error;
      return count ?? 0;
    },
  });
}

export interface DamagedStockRow extends TileInfo {
  godownId: string;
  godownName: string;
  damagedQty: number;
  goodQty: number;
}

/** Damaged stock per tile and godown. */
export function useDamagedStock(godownId: string) {
  return useQuery({
    queryKey: damageKeys.stock(godownId),
    queryFn: async (): Promise<DamagedStockRow[]> => {
      let q = getSupabase().from("stock").select(`product_id, godown_id, qty, damaged_qty, ${TILE}, godowns(name)`).gt("damaged_qty", 0);
      if (godownId) q = q.eq("godown_id", godownId);
      const rows = unwrap(await q) as unknown as {
        product_id: string;
        godown_id: string;
        qty: number;
        damaged_qty: number;
        products: RawTile;
        godowns: { name: string } | null;
      }[];
      return rows
        .map((r) => ({
          ...tile(r.product_id, r.products),
          godownId: r.godown_id,
          godownName: r.godowns?.name ?? "",
          damagedQty: Number(r.damaged_qty),
          goodQty: Number(r.qty),
        }))
        .sort((a, b) => a.godownName.localeCompare(b.godownName) || a.tileCode.localeCompare(b.tileCode));
    },
  });
}

export interface DamageResolution extends TileInfo {
  id: number;
  txnNo: string;
  kind: "write_off" | "repaired";
  godownName: string;
  qty: number;
  note: string | null;
  createdByName: string | null;
  createdAt: string;
}

/** What happened to damaged stock (admin only). */
export function useDamageResolutions(godownId: string) {
  return useQuery({
    queryKey: damageKeys.resolutions(godownId),
    queryFn: async (): Promise<DamageResolution[]> => {
      let q = getSupabase()
        .from("damage_resolutions")
        .select(`id, txn_no, kind, product_id, godown_id, qty, note, created_by, created_at, ${TILE}, godowns(name)`)
        .gte("created_at", retentionCutoffIso())
        .order("created_at", { ascending: false })
        .limit(50);
      if (godownId) q = q.eq("godown_id", godownId);
      const rows = unwrap(await q) as unknown as {
        id: number;
        txn_no: string;
        kind: "write_off" | "repaired";
        product_id: string;
        qty: number;
        note: string | null;
        created_by: string | null;
        created_at: string;
        products: RawTile;
        godowns: { name: string } | null;
      }[];
      const names = await fetchNames(rows.map((r) => r.created_by)).catch(() => new Map<string, string>());
      return rows.map((r) => ({
        ...tile(r.product_id, r.products),
        id: r.id,
        txnNo: r.txn_no,
        kind: r.kind,
        godownName: r.godowns?.name ?? "",
        qty: Number(r.qty),
        note: r.note,
        createdByName: r.created_by ? (names.get(r.created_by) ?? null) : null,
        createdAt: r.created_at,
      }));
    },
  });
}

function useInvalidateDamage() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: damageKeys.all });
    void qc.invalidateQueries({ queryKey: inventoryKeys.all });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    void qc.invalidateQueries({ queryKey: ["ledger"] });
  };
}

type DamageResult = { id: number; report_no: string; status: DamageStatus; version: number };

export function useCreateDamageReport() {
  const invalidate = useInvalidateDamage();
  return useMutation({
    mutationFn: async (v: { productId: string; godownId: string; qty: number; reason: string; files: File[]; approve: boolean }) => {
      assertOnline();
      const paths: string[] = [];
      for (const f of v.files) paths.push((await uploadSlipFile(f)).path);
      const res = await getSupabase().rpc("create_damage_report", {
        p_product_id: v.productId,
        p_godown_id: v.godownId,
        p_qty: v.qty,
        p_reason: v.reason,
        p_photo_paths: paths.length ? paths : undefined,
        p_approve: v.approve,
      });
      return unwrap(res) as unknown as DamageResult;
    },
    onSuccess: invalidate,
  });
}

export type DamageAction = "approve" | "reject" | "cancel";

export function useDamageAction() {
  const invalidate = useInvalidateDamage();
  return useMutation({
    mutationFn: async (v: { action: DamageAction; id: number; version: number; note?: string }) => {
      assertOnline();
      const supabase = getSupabase();
      const res =
        v.action === "approve"
          ? await supabase.rpc("approve_damage_report", { p_id: v.id, p_version: v.version, p_note: v.note || undefined })
          : v.action === "reject"
            ? await supabase.rpc("reject_damage_report", { p_id: v.id, p_version: v.version, p_note: v.note ?? "" })
            : await supabase.rpc("cancel_damage_report", { p_id: v.id, p_version: v.version });
      return unwrap(res) as unknown as DamageResult;
    },
    onSuccess: invalidate,
  });
}

export function useResolveDamage() {
  const invalidate = useInvalidateDamage();
  return useMutation({
    mutationFn: async (v: { productId: string; godownId: string; qty: number; kind: "write_off" | "repaired"; note: string }) => {
      assertOnline();
      const res = await getSupabase().rpc("resolve_damage", {
        p_product_id: v.productId,
        p_godown_id: v.godownId,
        p_qty: v.qty,
        p_kind: v.kind,
        p_note: v.note || undefined,
      });
      return unwrap(res) as unknown as { txn_no: string; damaged_left: number };
    },
    onSuccess: invalidate,
  });
}

export function useDeleteDamageReport() {
  const invalidate = useInvalidateDamage();
  return useMutation({
    mutationFn: async (id: number) => {
      assertOnline();
      const supabase = getSupabase();
      const res = unwrap(await supabase.rpc("delete_damage_report_permanently", { p_id: id })) as {
        id: number;
        report_no: string;
        slip_files?: string[];
      };
      if (res.slip_files?.length) {
        await supabase.storage.from(BUCKETS.slipUploads).remove(res.slip_files).catch(() => undefined);
      }
      return res;
    },
    onSuccess: invalidate,
  });
}

export function useDeleteDamageResolution() {
  const invalidate = useInvalidateDamage();
  return useMutation({
    mutationFn: async (id: number) => {
      assertOnline();
      return unwrap(await getSupabase().rpc("delete_damage_resolution_permanently", { p_id: id }));
    },
    onSuccess: invalidate,
  });
}
