"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@/frontend/lib/api-client";
import { assertOnline, unwrap } from "@/frontend/lib/db-errors";
import { getSupabase } from "@/frontend/lib/supabase";
import { masterKeys } from "@/frontend/queries/master-data";
import {
  chunk,
  normalizeText,
  productKey,
  SAVE_CHUNK,
  toImportPayload,
  type CheckedRow,
  type ExistingProduct,
  type UploadRow,
} from "@/shared/inventory-upload";

/**
 * Which of these rows' tile codes already exist, and what box size is saved
 * on each? One small query per company (and per 200 codes) — never the whole inventory.
 */
export async function fetchExisting(
  rows: Pick<UploadRow, "company" | "tileCode">[],
  companies: { id: string; name: string }[],
): Promise<Map<string, ExistingProduct>> {
  const idByName = new Map(companies.map((c) => [normalizeText(c.name), c.id]));
  const codesByCompany = new Map<string, Set<string>>();
  for (const r of rows) {
    const id = idByName.get(normalizeText(r.company));
    const code = normalizeText(r.tileCode);
    if (!id || !code) continue;
    if (!codesByCompany.has(id)) codesByCompany.set(id, new Set());
    codesByCompany.get(id)!.add(code);
  }
  const nameById = new Map(companies.map((c) => [c.id, c.name]));
  const existing = new Map<string, ExistingProduct>();
  const supabase = getSupabase();
  for (const [companyId, codes] of codesByCompany) {
    for (const part of chunk([...codes], 200)) {
      const found = unwrap(
        await supabase
          .from("products")
          .select("id, tile_code_norm, stock_unit, pieces_per_box, sqft_per_box, sqft_per_piece")
          .eq("company_id", companyId)
          .in("tile_code_norm", part),
      );
      for (const p of found)
        existing.set(productKey(nameById.get(companyId) ?? "", p.tile_code_norm ?? ""), {
          id: p.id,
          unit: p.stock_unit,
          piecesPerBox: p.pieces_per_box,
          sqftPerBox: p.sqft_per_box === null ? null : Number(p.sqft_per_box),
          sqftPerPiece: p.sqft_per_piece === null ? null : Number(p.sqft_per_piece),
        });
    }
  }
  return existing;
}

/**
 * Saved tiles among the codes typed so far (one company), so the form can
 * show their own box size instead of copied values. Keyed by productKey.
 */
export function useSavedConversions(company: { id: string; name: string } | undefined, tileCodes: string[]) {
  const codes = [...new Set(tileCodes.map(normalizeText).filter(Boolean))].sort();
  return useQuery({
    queryKey: ["saved-conversions", company?.id ?? "", codes],
    enabled: Boolean(company && codes.length),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: () => fetchExisting(codes.map((tileCode) => ({ company: company!.name, tileCode })), [company!]),
  });
}

export interface SavedRow {
  row: number;
  status: "created" | "stock_added" | "skipped" | "error";
  message: string;
  product_id: string | null;
}

export interface SaveResult {
  created: number;
  stockAdded: number;
  skipped: number;
  errors: number;
  rows: SavedRow[];
}

/**
 * Saves checked rows through the database function `import_products`, at
 * most 500 rows per call. Each row succeeds or fails on its own; nothing is
 * saved twice because the function re-checks for duplicates.
 */
export async function saveRows(
  checked: CheckedRow[],
  options: { onExisting: "skip" | "add_stock"; createMissing: boolean },
  onProgress?: (done: number, total: number) => void,
): Promise<SaveResult> {
  assertOnline();
  const payload = toImportPayload(checked);
  const result: SaveResult = { created: 0, stockAdded: 0, skipped: 0, errors: 0, rows: [] };
  let done = 0;
  for (const part of chunk(payload, SAVE_CHUNK)) {
    const { data, error } = await getSupabase().rpc("import_products", {
      p_rows: part,
      p_on_existing: options.onExisting,
      p_create_missing: options.createMissing,
    });
    if (error) {
      if (result.rows.length) {
        // Earlier parts are already saved: say exactly how far we got.
        throw new ApiClientError(
          0,
          "partial-save",
          `Saved ${done} of ${payload.length} rows, then stopped: ${error.message}. Check the inventory, then upload the remaining rows again — saved rows will be skipped as duplicates.`,
          result,
        );
      }
      unwrap({ data: null, error });
    }
    const summary = data as unknown as { created: number; stock_added: number; skipped: number; errors: number; rows: SavedRow[] };
    result.created += summary.created;
    result.stockAdded += summary.stock_added;
    result.skipped += summary.skipped;
    result.errors += summary.errors;
    result.rows.push(...summary.rows);
    done += part.length;
    onProgress?.(done, payload.length);
  }
  return result;
}

/** After saving: refresh lists that may have changed. */
export function useInvalidateAfterAdd() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: masterKeys.all });
    void qc.invalidateQueries({ queryKey: ["inventory"] });
    void qc.invalidateQueries({ queryKey: ["products"] });
  };
}
