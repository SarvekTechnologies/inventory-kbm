"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { assertOnline, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { inventoryKeys } from "@/frontend/queries/inventory";
import { thumbPath } from "@/frontend/queries/product-photos";
import { movementBeforeAfter } from "@/shared/boxes";
import { retentionCutoffIso, type StockUnit } from "@/shared/catalog";
import type { Database } from "@/shared/database.types";
import { BUCKETS } from "@/shared/supabase-config";

/**
 * Stock changes always go through database functions (admin only). Each
 * one updates the godown stock, the product total and the ledger in a
 * single transaction.
 */

function useRefreshStock() {
  const qc = useQueryClient();
  return (productId: string) => {
    void qc.invalidateQueries({ queryKey: inventoryKeys.all });
    void qc.invalidateQueries({ queryKey: inventoryKeys.product(productId) });
    void qc.invalidateQueries({ queryKey: ["ledger"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
}

export interface ReceiveInput {
  productId: string;
  godownId: string;
  qty: number;
  unit: StockUnit;
  note?: string;
}

export function useReceiveStock() {
  const refresh = useRefreshStock();
  return useMutation({
    mutationFn: async (v: ReceiveInput) => {
      assertOnline();
      return unwrap(
        await getSupabase().rpc("receive_stock", {
          p_product_id: v.productId,
          p_godown_id: v.godownId,
          p_qty: v.qty,
          p_unit: v.unit,
          p_note: v.note || undefined,
        }),
      );
    },
    onSuccess: (_d, v) => refresh(v.productId),
  });
}

export interface AdjustInput {
  productId: string;
  godownId: string;
  /** The quantity actually counted, in the product's stock unit. */
  countedQty: number;
  reason: string;
}

export function useAdjustStock() {
  const refresh = useRefreshStock();
  return useMutation({
    mutationFn: async (v: AdjustInput) => {
      assertOnline();
      return unwrap(
        await getSupabase().rpc("adjust_stock", {
          p_product_id: v.productId,
          p_godown_id: v.godownId,
          p_counted_qty: v.countedQty,
          p_reason: v.reason,
        }),
      );
    },
    onSuccess: (_d, v) => refresh(v.productId),
  });
}

export interface TransferInput {
  productId: string;
  fromGodownId: string;
  toGodownId: string;
  qty: number;
  unit: StockUnit;
  note?: string;
}

export function useTransferStock() {
  const refresh = useRefreshStock();
  return useMutation({
    mutationFn: async (v: TransferInput) => {
      assertOnline();
      return unwrap(
        await getSupabase().rpc("transfer_stock", {
          p_product_id: v.productId,
          p_from_godown_id: v.fromGodownId,
          p_to_godown_id: v.toGodownId,
          p_qty: v.qty,
          p_unit: v.unit,
          p_note: v.note || undefined,
        }),
      );
    },
    onSuccess: (_d, v) => refresh(v.productId),
  });
}

// ── Product edits (admin; RLS + column grants keep stock totals out of reach) ──

export type ProductUpdate = Pick<
  Database["public"]["Tables"]["products"]["Update"],
  "tile_code" | "company_id" | "size_id" | "category_id" | "stock_unit" | "sqft_per_piece" | "pieces_per_box" | "sqft_per_box" | "low_stock_threshold" | "active" | "image_path"
>;

export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: ProductUpdate }) => {
      assertOnline();
      unwrap(await getSupabase().from("products").update(patch).eq("id", id).select("id").single(), "Another tile with this code already exists for this company.");
    },
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: inventoryKeys.all });
      void qc.invalidateQueries({ queryKey: inventoryKeys.product(v.id) });
    },
  });
}

/**
 * Permanently deletes a product and all rows/photos referencing it from the
 * database and storage (admin only).
 */
export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      assertOnline();
      const supabase = getSupabase();
      const res = unwrap(await supabase.rpc("delete_product_permanently", { p_product_id: id })) as {
        id: string;
        tile_code: string;
        product_images?: string[];
        slip_files?: string[];
      };
      const prodPaths = (res.product_images ?? []).flatMap((p) => [p, thumbPath(p)]);
      if (prodPaths.length) {
        await supabase.storage.from(BUCKETS.productImages).remove(prodPaths).catch(() => undefined);
      }
      if (res.slip_files?.length) {
        await supabase.storage.from(BUCKETS.slipUploads).remove(res.slip_files).catch(() => undefined);
      }
      return res;
    },
    onSuccess: (_res, id) => {
      void qc.invalidateQueries({ queryKey: inventoryKeys.all });
      void qc.removeQueries({ queryKey: inventoryKeys.product(id) });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      void qc.invalidateQueries({ queryKey: ["ledger"] });
      void qc.invalidateQueries({ queryKey: ["slips"] });
      void qc.invalidateQueries({ queryKey: ["display"] });
      void qc.invalidateQueries({ queryKey: ["damage"] });
    },
  });
}

// ── Ledger for one product ──────────────────────────────────────────────

export interface Movement {
  id: number;
  productId: string | null;
  createdAt: string;
  kind: Database["public"]["Enums"]["movement_kind"];
  qtyBefore: number;
  qtyChange: number;
  qtyAfter: number;
  note: string | null;
  godownName: string;
  slipId: string | null;
  slipNo: string | null;
  customerName: string | null;
  tileCode: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  byName: string | null;
}

export const MOVEMENT_COLUMNS =
  "id, product_id, created_at, kind, qty_change, qty_after, note, slip_id, created_by, godowns(name), products(tile_code, stock_unit, pieces_per_box), loading_slips(slip_no, customer_name)";

interface RawMovement {
  id: number;
  product_id: string | null;
  created_at: string;
  kind: Movement["kind"];
  qty_change: number;
  qty_after: number;
  note: string | null;
  slip_id: string | null;
  created_by: string | null;
  godowns: { name: string } | null;
  products: { tile_code: string; stock_unit: StockUnit; pieces_per_box: number | null } | null;
  loading_slips: { slip_no: string; customer_name: string | null } | null;
}

export function toMovement(r: RawMovement, names: Map<string, string>): Movement {
  const { before, change, after } = movementBeforeAfter(Number(r.qty_after), Number(r.qty_change));
  return {
    id: r.id,
    productId: r.product_id,
    createdAt: r.created_at,
    kind: r.kind,
    qtyBefore: before,
    qtyChange: change,
    qtyAfter: after,
    // The bulk "add products" function stamps every row with this note; it adds nothing.
    note: r.note === "Excel import" ? null : r.note,
    godownName: r.godowns?.name ?? "",
    slipId: r.slip_id,
    slipNo: r.loading_slips?.slip_no ?? null,
    customerName: r.loading_slips?.customer_name ?? null,
    tileCode: r.products?.tile_code ?? "",
    unit: r.products?.stock_unit ?? "piece",
    piecesPerBox: r.products?.pieces_per_box ?? null,
    byName: r.created_by ? (names.get(r.created_by) ?? null) : null,
  };
}

/** Names for a set of user ids (admins can read every profile). */
export async function fetchNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (unique.length === 0) return new Map();
  const rows = unwrap(await getSupabase().from("profiles").select("id, full_name").in("id", unique));
  return new Map(rows.map((r) => [r.id, r.full_name]));
}

export function useProductMovements(productId: string, limit = 10) {
  return useQuery({
    queryKey: ["ledger", "product", productId, limit],
    queryFn: async () => {
      const rows = unwrap(
        await getSupabase()
          .from("stock_movements")
          .select(MOVEMENT_COLUMNS)
          .eq("product_id", productId)
          .gte("created_at", retentionCutoffIso())
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit),
      ) as unknown as RawMovement[];
      const names = await fetchNames(rows.map((r) => r.created_by));
      return rows.map((r) => toMovement(r, names));
    },
  });
}

export const MOVEMENT_LABEL: Record<Movement["kind"], string> = {
  receipt: "Stock received",
  adjustment: "Stock count correction",
  transfer_out: "Moved out",
  transfer_in: "Moved in",
  slip_finalize: "Loading slip",
  slip_reverse: "Loading slip undone",
  import: "Added (Add products & stock)",
  to_display: "Sent to display",
  from_display: "Back from display",
  damage: "Marked damaged",
  damage_repaired: "Damaged stock repaired",
};

/** Short verb describing whether stock came in or was deducted/moved out. */
export function movementDirectionLabel(kind: Movement["kind"], qtyChange: number): string {
  switch (kind) {
    case "receipt":
    case "import":
      return "Received";
    case "slip_finalize":
      return "Deducted";
    case "slip_reverse":
      return "Restored";
    case "transfer_in":
      return "Moved in";
    case "transfer_out":
      return "Moved out";
    case "to_display":
      return "To display";
    case "from_display":
      return "Returned";
    case "damage":
      return "Damaged";
    case "damage_repaired":
      return "Repaired";
    case "adjustment":
      return qtyChange >= 0 ? "Added" : "Deducted";
  }
}
