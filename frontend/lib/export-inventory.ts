"use client";

import { unwrap } from "@/frontend/lib/db-errors";
import { loadExcelWorkbook, triggerDownload } from "@/frontend/lib/export-reports";
import { buildSizeReportSheets, expandProductsToSizeReportRows } from "@/frontend/lib/size-report";
import { getSupabase } from "@/frontend/lib/supabase";
import { fetchProductPage, fetchSearchInventoryPage, type ProductRow } from "@/frontend/queries/inventory";
import { effectiveBoxSize, splitBoxes, sqftForStock } from "@/shared/boxes";
import { EMPTY_PRODUCT_FILTERS, type ProductFilters } from "@/shared/catalog";
import { SETUP_LABEL, unitSetup, unitWord } from "@/shared/units";

/** Upper bound for one export; larger catalogues should filter by company. */
export const EXPORT_MAX_ROWS = 50_000;
const EXPORT_PAGE_SIZE = 1000;
const STOCK_IN_CHUNK = 200;

/**
 * Builds an .xlsx of the inventory in the browser, reading 1,000 rows per
 * request (keyset pages), and downloads it. ExcelJS loads only when used.
 */
export async function exportInventory(filters: Partial<ProductFilters> = {}, onProgress?: (rows: number) => void): Promise<number> {
  const f: ProductFilters = { ...EMPTY_PRODUCT_FILTERS, ...filters };
  const wb = await loadExcelWorkbook();
  const ws = wb.addWorksheet("Inventory");
  ws.columns = [
    { header: "Company", key: "company", width: 22 },
    { header: "Tile code", key: "code", width: 18 },
    { header: "Size", key: "size", width: 10 },
    { header: "Category", key: "category", width: 16 },
    { header: "Unit", key: "unit", width: 12 },
    { header: "Counted in", key: "countedIn", width: 11 },
    { header: "In godowns", key: "qty", width: 12 },
    { header: "Damaged", key: "damaged", width: 10 },
    { header: "On display", key: "display", width: 11 },
    { header: "Total stock", key: "physical", width: 12 },
    { header: "Pieces per box", key: "ppb", width: 14 },
    { header: "Sq ft per box", key: "spb", width: 13 },
    { header: "Boxes", key: "boxes", width: 10 },
    { header: "Loose pieces", key: "loose", width: 12 },
    { header: "Sq ft (info)", key: "sqft", width: 12 },
    { header: "Low-stock alert", key: "low", width: 15 },
    { header: "Low stock?", key: "isLow", width: 11 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];

  let cursor = null;
  let rows = 0;
  do {
    const page = await fetchProductPage(f, cursor, EXPORT_PAGE_SIZE);
    for (const p of page.rows) {
      // Boxes use this tile's own box size; blank when it has none.
      const boxed = p.unit === "piece" && p.piecesPerBox;
      const split = boxed ? splitBoxes(p.totalQty, p.piecesPerBox) : null;
      ws.addRow({
        ppb: p.piecesPerBox ?? "",
        spb: p.sqftPerBox ?? "",
        boxes: split ? split.boxes : "",
        loose: split ? split.loose : "",
        sqft: sqftForStock(p.totalQty, p.unit === "piece" && p.piecesPerBox ? { ...effectiveBoxSize(p, p.sizeLabel), unit: p.unit } : p) ?? "",
        company: p.companyName,
        code: p.tileCode,
        size: p.sizeLabel,
        category: p.categoryName ?? "",
        unit: SETUP_LABEL[unitSetup(p)],
        // The stock numbers below are in this unit.
        countedIn: unitWord(p.unit, 2),
        qty: p.totalQty,
        damaged: p.damagedTotal,
        display: p.displayTotal,
        physical: p.totalQty + p.displayTotal + p.damagedTotal,
        low: p.lowStockThreshold,
        isLow: p.isLowStock ? "Yes" : "",
      });
    }
    rows += page.rows.length;
    onProgress?.(rows);
    cursor = page.next;
  } while (cursor && rows < EXPORT_MAX_ROWS);

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  triggerDownload(blob, `inventory-${new Date().toISOString().slice(0, 10)}.xlsx`);
  return rows;
}

export interface SizeGodownExportOptions extends Partial<ProductFilters> {
  sizeLabels?: string[];
  godownName?: string;
  includeZero?: boolean;
}

interface RawProductGodownStockRow {
  product_id: string;
  qty: number;
  display_qty: number | null;
  godowns: { name: string; active: boolean } | null;
}

/**
 * Downloads a compact Excel report grouped into one sheet per Size with:
 * Godown Name, Box, and Tile Code — honouring ALL active stock, quantity,
 * godown, search, unit, low-stock, and status filters.
 */
export async function exportSizeGodownReport(
  options: SizeGodownExportOptions = {},
  onProgress?: (rows: number) => void,
): Promise<number> {
  const f: ProductFilters = {
    ...EMPTY_PRODUCT_FILTERS,
    ...options,
    sizeIds: options.sizeIds ?? [],
    companyId: options.companyId ?? "",
  };
  const supabase = getSupabase();

  // 1. Fetch the exact matching filtered products from the server-side search RPC.
  const matchedProducts: ProductRow[] = [];
  let offset = 0;
  while (matchedProducts.length < EXPORT_MAX_ROWS) {
    const page = await fetchSearchInventoryPage(f, offset, EXPORT_PAGE_SIZE);
    matchedProducts.push(...page.rows);
    onProgress?.(matchedProducts.length);
    if (page.nextOffset === null || page.rows.length === 0) break;
    offset = page.nextOffset;
  }

  if (matchedProducts.length === 0) return 0;

  // 2. Resolve godown-level available quantities for those exact matching products.
  let godownName = options.godownName ?? "";
  if (f.godownId && !godownName) {
    const gRow = unwrap(await supabase.from("godowns").select("name").eq("id", f.godownId).maybeSingle());
    godownName = gRow?.name ?? "Selected godown";
  }

  const rawGodownStocks: { productId: string; godownName: string; qty: number; displayQty: number }[] = [];
  if (!f.godownId && f.stockState !== "out_of_stock") {
    const ids = matchedProducts.map((p) => p.id);
    for (let i = 0; i < ids.length; i += STOCK_IN_CHUNK) {
      const chunk = ids.slice(i, i + STOCK_IN_CHUNK);
      const batch = unwrap(
        await supabase
          .from("stock")
          .select("product_id, qty, display_qty, godowns!inner(name, active)")
          .in("product_id", chunk)
          .eq("godowns.active", true)
          .gt("qty", 0),
      ) as unknown as RawProductGodownStockRow[];
      for (const r of batch) {
        if (!r.godowns) continue;
        rawGodownStocks.push({
          productId: r.product_id,
          godownName: r.godowns.name,
          qty: Number(r.qty),
          displayQty: Number(r.display_qty ?? 0),
        });
      }
    }
  }

  const hasQtyOrStockFilter = Boolean(
    options.includeZero ||
      f.stockState === "out_of_stock" ||
      f.maxBoxes !== null ||
      f.minQty !== null ||
      f.maxQty !== null ||
      f.lowOnly ||
      f.q.trim() ||
      f.status === "inactive",
  );

  const collected = expandProductsToSizeReportRows(matchedProducts, rawGodownStocks, {
    godownId: f.godownId || undefined,
    godownName,
    stockState: f.stockState,
    includeZeroFallback: f.stockState !== "in_stock" && hasQtyOrStockFilter,
  });

  if (collected.length === 0) return 0;

  const sheets = buildSizeReportSheets(collected, f.sizeIds);
  const wb = await loadExcelWorkbook();
  for (const sheet of sheets) {
    const ws = wb.addWorksheet(sheet.name);
    ws.columns = [
      { header: "Godown Name", key: "godownName", width: 24 },
      { header: "Box", key: "box", width: 18 },
      { header: "Tile Code", key: "tileCode", width: 22 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    for (const row of sheet.rows) {
      ws.addRow(row);
    }
  }

  const sizePart =
    options.sizeLabels && options.sizeLabels.length === 1
      ? options.sizeLabels[0]!.replace(/[^a-zA-Z0-9._-]+/g, "-")
      : f.sizeIds.length > 0
        ? `${f.sizeIds.length}-sizes`
        : "all-sizes";
  const suffix = `${f.godownId ? "-godown" : ""}${hasQtyOrStockFilter ? "-filtered" : ""}`;
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  triggerDownload(blob, `size-stock-${sizePart}${suffix}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  return collected.length;
}
