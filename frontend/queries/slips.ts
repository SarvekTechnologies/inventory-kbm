"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { apiFetch } from "@/frontend/lib/api-client";
import { assertOnline, toClientError, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { inventoryKeys } from "@/frontend/queries/inventory";
import { fetchNames } from "@/frontend/queries/stock";
import { isUuid, type StockUnit } from "@/shared/catalog";
import {
  attachmentKind,
  MAX_ATTACHMENT_BYTES,
  SLIP_PAGE_SIZE,
  STAFF_SLIP_DAYS,
  type SlipLinePayload,
  type SlipStatus,
} from "@/shared/slips";
import { BUCKETS } from "@/shared/supabase-config";

/**
 * Loading slips. Reads use RLS (admins: all; staff: their own from the last
 * two days). Every change goes through a database function that checks
 * the role, the status and the version.
 */

export const slipKeys = {
  all: ["slips"] as const,
  list: (scope: string, status: string) => ["slips", "list", scope, status] as const,
  detail: (id: string) => ["slips", "detail", id] as const,
  pending: ["slips", "pending-count"] as const,
};

export interface SlipSummary {
  id: string;
  slipNo: string;
  status: SlipStatus;
  source: "manual" | "upload";
  customerName: string | null;
  vehicleNo: string | null;
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
  lineCount: number;
  hasAttachment: boolean;
}

const SUMMARY_COLUMNS =
  "id, slip_no, status, source, customer_name, vehicle_no, created_at, created_by, attachment_path, loading_slip_items(count)";

interface RawSummary {
  id: string;
  slip_no: string;
  status: SlipStatus;
  source: "manual" | "upload";
  customer_name: string | null;
  vehicle_no: string | null;
  created_at: string;
  created_by: string | null;
  attachment_path: string | null;
  loading_slip_items: { count: number }[];
}

interface Cursor {
  createdAt: string;
  id: string;
}

/**
 * Slip lists, newest first, 20 per page.
 * scope "mine" = my slips from the last two days; "all" = every slip (admin).
 */
export function useSlipList(scope: "mine" | "all", status: SlipStatus | "" = "") {
  return useInfiniteQuery({
    queryKey: slipKeys.list(scope, status),
    initialPageParam: null as Cursor | null,
    queryFn: async ({ pageParam }) => {
      const supabase = getSupabase();
      let q = supabase.from("loading_slips").select(SUMMARY_COLUMNS).neq("status", "uploading");
      if (scope === "mine") {
        const { data } = await supabase.auth.getClaims();
        const uid = data?.claims.sub;
        if (!uid) throw toClientError({ code: "42501", message: "Not signed in" });
        q = q.eq("created_by", uid).gte("created_at", new Date(Date.now() - STAFF_SLIP_DAYS * 86_400_000).toISOString());
      }
      if (status) q = q.eq("status", status);
      if (pageParam) q = q.or(`created_at.lt."${pageParam.createdAt}",and(created_at.eq."${pageParam.createdAt}",id.lt.${pageParam.id})`);
      const rows = unwrap(
        await q.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(SLIP_PAGE_SIZE),
      ) as unknown as RawSummary[];
      const names = scope === "all" ? await fetchNames(rows.map((r) => r.created_by)) : new Map<string, string>();
      const items: SlipSummary[] = rows.map((r) => ({
        id: r.id,
        slipNo: r.slip_no,
        status: r.status,
        source: r.source,
        customerName: r.customer_name,
        vehicleNo: r.vehicle_no,
        createdAt: r.created_at,
        createdBy: r.created_by,
        createdByName: r.created_by ? (names.get(r.created_by) ?? null) : null,
        lineCount: r.loading_slip_items[0]?.count ?? 0,
        hasAttachment: Boolean(r.attachment_path),
      }));
      const last = rows[rows.length - 1];
      return { items, next: rows.length === SLIP_PAGE_SIZE && last ? { createdAt: last.created_at, id: last.id } : null };
    },
    getNextPageParam: (last) => last.next,
    staleTime: 15_000,
  });
}

export interface SlipLine {
  id: number;
  lineNo: number;
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  stockUnit: StockUnit;
  sqftPerPiece: number | null;
  piecesPerBox: number | null;
  godownId: string;
  godownName: string;
  qty: number;
  unit: StockUnit;
}

export interface SlipFile {
  path: string;
  previewPath?: string | null;
  type: "image" | "pdf";
}

export interface SlipDetail extends SlipSummary {
  version: number;
  notes: string | null;
  attachmentPath: string | null;
  attachmentType: "image" | "pdf" | null;
  /** Every uploaded file, first one first (attachmentPath + the extra photos). */
  attachments: SlipFile[];
  /** Set when the uploaded file was deleted by the 5-day cleanup. */
  attachmentRemovedAt: string | null;
  submittedAt: string | null;
  finalizedAt: string | null;
  finalizedByName: string | null;
  rejectedReason: string | null;
  reversedReason: string | null;
  lines: SlipLine[];
}

export async function fetchSlip(id: string): Promise<SlipDetail | null> {
  if (!isUuid(id)) return null;
  const supabase = getSupabase();
  const s = unwrap(
    await supabase
      .from("loading_slips")
      .select(
        "id, slip_no, status, source, customer_name, vehicle_no, notes, created_at, created_by, version, attachment_path, attachment_type, extra_attachment_paths, preview_paths, attachment_removed_at, submitted_at, finalized_at, finalized_by, rejected_reason, reversed_reason",
      )
      .eq("id", id)
      .maybeSingle(),
  );
  if (!s) return null;
  const items = unwrap(
    await supabase
      .from("loading_slip_items")
      .select("id, line_no, product_id, godown_id, qty, unit, products(tile_code, stock_unit, sqft_per_piece, pieces_per_box, companies(name), sizes(label)), godowns(name)")
      .eq("slip_id", id)
      .order("line_no"),
  ) as unknown as {
    id: number;
    line_no: number;
    product_id: string;
    godown_id: string;
    qty: number;
    unit: StockUnit;
    products: { tile_code: string; stock_unit: StockUnit; sqft_per_piece: number | null; pieces_per_box: number | null; companies: { name: string } | null; sizes: { label: string } | null } | null;
    godowns: { name: string } | null;
  }[];
  const names = await fetchNames([s.created_by, s.finalized_by]).catch(() => new Map<string, string>());
  return {
    id: s.id,
    slipNo: s.slip_no,
    status: s.status,
    source: s.source,
    customerName: s.customer_name,
    vehicleNo: s.vehicle_no,
    notes: s.notes,
    createdAt: s.created_at,
    createdBy: s.created_by,
    createdByName: s.created_by ? (names.get(s.created_by) ?? null) : null,
    version: s.version,
    attachmentPath: s.attachment_path,
    attachmentType: s.attachment_type === "pdf" ? "pdf" : s.attachment_type === "image" ? "image" : null,
    attachments: [
      ...(s.attachment_path
        ? [{ path: s.attachment_path, previewPath: s.preview_paths?.[0] || null, type: s.attachment_type === "pdf" ? ("pdf" as const) : ("image" as const) }]
        : []),
      ...(s.extra_attachment_paths ?? []).map((path, idx) => ({
        path,
        previewPath: s.preview_paths?.[idx + 1] || null,
        type: /\.pdf$/i.test(path) ? ("pdf" as const) : ("image" as const),
      })),
    ],
    attachmentRemovedAt: s.attachment_removed_at,
    hasAttachment: Boolean(s.attachment_path),
    submittedAt: s.submitted_at,
    finalizedAt: s.finalized_at,
    finalizedByName: s.finalized_by ? (names.get(s.finalized_by) ?? null) : null,
    rejectedReason: s.rejected_reason,
    reversedReason: s.reversed_reason,
    lineCount: items.length,
    lines: items.map((i) => ({
      id: i.id,
      lineNo: i.line_no,
      productId: i.product_id,
      tileCode: i.products?.tile_code ?? "",
      companyName: i.products?.companies?.name ?? "",
      sizeLabel: i.products?.sizes?.label ?? "",
      stockUnit: i.products?.stock_unit ?? i.unit,
      sqftPerPiece: i.products?.sqft_per_piece === null || i.products?.sqft_per_piece === undefined ? null : Number(i.products.sqft_per_piece),
      piecesPerBox: i.products?.pieces_per_box ?? null,
      godownId: i.godown_id,
      godownName: i.godowns?.name ?? "",
      qty: Number(i.qty),
      unit: i.unit,
    })),
  };
}

export function useSlip(id: string) {
  return useQuery({ queryKey: slipKeys.detail(id), queryFn: () => fetchSlip(id) });
}

/** Short-lived links for several slip files at once (same order as the paths). */
export function useAttachmentUrls(paths: string[], enabled = true) {
  return useQuery({
    queryKey: ["slips", "attachments", paths],
    enabled: enabled && paths.length > 0,
    staleTime: 4 * 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabase().storage.from(BUCKETS.slipUploads).createSignedUrls(paths, 300);
      if (error) throw toClientError({ message: error.message, code: "storage" });
      return paths.map((p) => data.find((d) => d.path === p)?.signedUrl ?? null);
    },
  });
}

/** Uploads a photo or PDF of a paper slip into the user's own folder. */
export async function uploadSlipFile(file: File): Promise<{ path: string; type: "image" | "pdf" }> {
  assertOnline();
  const kind = attachmentKind(file.type);
  if (!kind) throw toClientError({ code: "P0001", hint: "bad-attachment", message: "Upload a photo (JPG, PNG, WebP) or a PDF." });
  if (file.size > MAX_ATTACHMENT_BYTES) throw toClientError({ code: "P0001", hint: "bad-attachment", message: "The file is larger than 10 MB." });
  const supabase = getSupabase();
  const { data } = await supabase.auth.getClaims();
  const uid = data?.claims.sub;
  if (!uid) throw toClientError({ code: "42501", message: "Not signed in" });
  const ext = kind === "pdf" ? "pdf" : (file.type.split("/")[1] ?? "jpg").replace("jpeg", "jpg");
  const path = `${uid}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKETS.slipUploads).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw toClientError({ message: error.message, code: "storage" });
  return { path, type: kind };
}

// ── Mutations ────────────────────────────────────────────────────────────

interface SlipResult {
  id: string;
  slip_no: string;
  status: SlipStatus;
  version: number;
}

function useInvalidateSlips() {
  const qc = useQueryClient();
  return (id?: string, stockChanged = false) => {
    void qc.invalidateQueries({ queryKey: slipKeys.all });
    if (id) void qc.invalidateQueries({ queryKey: slipKeys.detail(id) });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    if (stockChanged) {
      void qc.invalidateQueries({ queryKey: inventoryKeys.all });
      void qc.invalidateQueries({ queryKey: ["ledger"] });
      void qc.invalidateQueries({ queryKey: ["slips", "batch-stock"] });
      void qc.invalidateQueries({ queryKey: ["slips", "stock-preview"] });
    }
  };
}

export interface SlipFields {
  customerName: string;
  vehicleNo: string;
  notes: string;
}

export function useCreateSlip() {
  const invalidate = useInvalidateSlips();
  return useMutation({
    mutationFn: async (v: SlipFields & { items: SlipLinePayload[]; submit: boolean; files?: File[] }) => {
      assertOnline();
      // One after another, so a slow phone connection isn't flooded.
      const uploaded: { path: string; type: "image" | "pdf" }[] = [];
      for (const f of v.files ?? []) uploaded.push(await uploadSlipFile(f));
      const [attachment, ...extra] = uploaded;
      const res = await getSupabase().rpc("create_slip", {
        p_items: v.items as unknown as never,
        p_customer_name: v.customerName || undefined,
        p_vehicle_no: v.vehicleNo || undefined,
        p_notes: v.notes || undefined,
        p_submit: v.submit,
        p_attachment_path: attachment?.path,
        p_attachment_type: attachment?.type,
        p_extra_paths: extra.length ? extra.map((x) => x.path) : undefined,
      });
      return unwrap(res) as unknown as SlipResult;
    },
    onSuccess: (r) => invalidate(r.id),
  });
}

export function useUpdateSlip() {
  const invalidate = useInvalidateSlips();
  return useMutation({
    mutationFn: async (v: SlipFields & { id: string; version: number; items: SlipLinePayload[]; submit: boolean }) => {
      assertOnline();
      const res = await getSupabase().rpc("update_slip", {
        p_slip_id: v.id,
        p_version: v.version,
        p_items: v.items as unknown as never,
        p_customer_name: v.customerName || undefined,
        p_vehicle_no: v.vehicleNo || undefined,
        p_notes: v.notes || undefined,
        p_submit: v.submit,
      });
      return unwrap(res) as unknown as SlipResult;
    },
    onSuccess: (r) => invalidate(r.id),
  });
}

export type SlipAction = "submit" | "cancel" | "finalize" | "reject" | "reverse";

export function useSlipAction() {
  const invalidate = useInvalidateSlips();
  return useMutation({
    mutationFn: async ({ action, id, version, reason }: { action: SlipAction; id: string; version: number; reason?: string }) => {
      assertOnline();
      const supabase = getSupabase();
      const base = { p_slip_id: id, p_version: version };
      const res =
        action === "submit"
          ? await supabase.rpc("submit_slip", base)
          : action === "cancel"
            ? await supabase.rpc("cancel_slip", base)
            : action === "finalize"
              ? await supabase.rpc("finalize_slip", base)
              : action === "reject"
                ? await supabase.rpc("reject_slip", { ...base, p_reason: reason ?? "" })
                : await supabase.rpc("reverse_slip", { ...base, p_reason: reason ?? "" });
      return unwrap(res) as unknown as SlipResult;
    },
    onSuccess: (r, v) => invalidate(r.id, v.action === "finalize" || v.action === "reverse"),
  });
}

/**
 * Finds the adjacent waiting (submitted) slip to open after finalizing a slip:
 *  - First looks for the next slip after (createdAt, id) in newest-first order
 *    (starting from first -> moves to second).
 *  - If none (meaning the finalized slip was the last one), falls back to the
 *    previous waiting slip (starting from last -> moves to second-last).
 */
export async function findAdjacentWaitingSlip(
  createdAt: string,
  id: string,
): Promise<{ id: string; slipNo: string } | null> {
  const supabase = getSupabase();
  const nextRows = unwrap(
    await supabase
      .from("loading_slips")
      .select("id, slip_no")
      .eq("status", "submitted")
      .neq("id", id)
      .or(`created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt.${id})`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1),
  );
  if (nextRows[0]) return { id: nextRows[0].id, slipNo: nextRows[0].slip_no };

  const prevRows = unwrap(
    await supabase
      .from("loading_slips")
      .select("id, slip_no")
      .eq("status", "submitted")
      .neq("id", id)
      .or(`created_at.gt."${createdAt}",and(created_at.eq."${createdAt}",id.gt.${id})`)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1),
  );
  return prevRows[0] ? { id: prevRows[0].id, slipNo: prevRows[0].slip_no } : null;
}

export function useDeleteSlip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      assertOnline();
      const res = unwrap(await getSupabase().rpc("delete_slip_permanently", { p_slip_id: id })) as {
        id: string;
        slip_no: string;
        slip_files?: string[];
      };
      if (res.slip_files?.length) {
        await getSupabase().storage.from(BUCKETS.slipUploads).remove(res.slip_files).catch(() => undefined);
      }
      return res;
    },
    onSuccess: (_res, id) => {
      void qc.invalidateQueries({ queryKey: slipKeys.all });
      void qc.removeQueries({ queryKey: slipKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      void qc.invalidateQueries({ queryKey: ["ledger"] });
    },
  });
}

const CLEANUP_FLAG = "kbm:slips-cleanup-checked";

/**
 * Admin only: asks the server to clean up slips older than 5 days. Runs at
 * most once per browser session; the database itself allows one run a day.
 * Failures are silent — the next day's visit tries again.
 */
export function useOldSlipCleanup(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    if (window.sessionStorage.getItem(CLEANUP_FLAG)) return;
    const timer = window.setTimeout(() => {
      if (window.sessionStorage.getItem(CLEANUP_FLAG)) return;
      window.sessionStorage.setItem(CLEANUP_FLAG, "1");
      apiFetch<{
        ran: boolean;
        deletedSlips: number;
        keptSlipsFilesRemoved: number;
        auditDeleted?: number;
        extraDeleted?: number;
      }>("/api/slips/cleanup", { method: "POST", body: {} })
        .then((r) => {
          if (r.deletedSlips || r.keptSlipsFilesRemoved) void qc.invalidateQueries({ queryKey: slipKeys.all });
          if (r.auditDeleted) void qc.invalidateQueries({ queryKey: ["audit"] });
          if (r.extraDeleted) {
            void qc.invalidateQueries({ queryKey: ["display"] });
            void qc.invalidateQueries({ queryKey: ["damage"] });
          }
        })
        .catch(() => window.sessionStorage.removeItem(CLEANUP_FLAG));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [enabled, qc]);
}

export interface BatchStockRow {
  productId: string;
  godownId: string;
  qty: number;
  displayQty: number;
}

async function fetchBatchStock(ids: string[]): Promise<BatchStockRow[]> {
  const rows = unwrap(await getSupabase().from("stock").select("product_id, godown_id, qty, display_qty").in("product_id", ids));
  return rows.map((r) => ({ productId: r.product_id, godownId: r.godown_id, qty: Number(r.qty), displayQty: Number(r.display_qty) }));
}

/** Current godown stock for the tiles on a slip (finalize preview). Refetched each time it's shown. */
export function useSlipStock(productIds: string[], enabled: boolean) {
  const ids = [...new Set(productIds)].sort();
  return useQuery({
    queryKey: ["slips", "stock-preview", ids],
    enabled: enabled && ids.length > 0,
    staleTime: 0,
    queryFn: () => fetchBatchStock(ids),
  });
}

/** Batched godown stock for SlipEditor godown filtering and auto-selection. */
export function useBatchProductStock(productIds: string[], enabled = true) {
  const ids = [...new Set(productIds)].sort();
  return useQuery({
    queryKey: ["slips", "batch-stock", ids],
    enabled: enabled && ids.length > 0,
    staleTime: 15_000,
    queryFn: () => fetchBatchStock(ids),
  });
}
