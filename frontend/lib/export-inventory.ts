"use client";

import { unwrap } from "@/frontend/lib/db-errors";
import { buildSizeReportSheets, type SizeReportRow } from "@/frontend/lib/size-report";
import { getSupabase } from "@/frontend/lib/supabase";
import { fetchProductPage } from "@/frontend/queries/inventory";
import { effectiveBoxSize, splitBoxes, sqftForStock } from "@/shared/boxes";
import { EMPTY_PRODUCT_FILTERS, type ProductFilters, type StockUnit } from "@/shared/catalog";
import { SETUP_LABEL, unitSetup, unitWord } from "@/shared/units";

/** Upper bound for one export; larger catalogues should filter by company. */
export const EXPORT_MAX_ROWS = 20_000;

/**
 * Builds an .xlsx of the inventory in the browser, reading 1,000 rows per
 * request (keyset pages), and downloads it. ExcelJS loads only when used.
 */
export async function exportInventory(filters: Partial<ProductFilters> = {}, onProgress?: (rows: number) => void): Promise<number> {
  const f: ProductFilters = { ...EMPTY_PRODUCT_FILTERS, ...filters };
  const { Workbook } = await import("exceljs");
  const wb = new Workbook();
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
    const page = await fetchProductPage(f, cursor, 1000);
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
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `inventory-${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return rows;
}

interface RawSizeStockRow {
  qty: number;
  godowns: { name: string } | null;
  products: {
    tile_code: string;
    size_id: string;
    stock_unit: StockUnit;
    pieces_per_box: number | null;
    sizes: { label: string } | null;
  } | null;
}

/**
 * Downloads a simple Excel report filtered by the chosen size(s) with ONLY:
 * Godown Name, Box, and Tile Code. Returns row count (0 if nothing has stock).
 */
export async function exportSizeGodownReport(
  options: { sizeIds?: string[]; sizeLabels?: string[]; companyId?: string } = {},
  onProgress?: (rows: number) => void,
): Promise<number> {
  const sizeIds = options.sizeIds ?? [];
  const companyId = options.companyId ?? "";
  const supabase = getSupabase();
  const collected: SizeReportRow[] = [];
  let offset = 0;
  const PAGE = 1000;

  while (collected.length < EXPORT_MAX_ROWS) {
    let q = supabase
      .from("stock")
      .select("qty, godown_id, product_id, godowns!inner(name, active), products!inner(tile_code, size_id, company_id, stock_unit, pieces_per_box, active, sizes(label))")
      .eq("products.active", true)
      .eq("godowns.active", true)
      .gt("qty", 0);
    if (sizeIds.length > 0) q = q.in("products.size_id", sizeIds);
    if (companyId) q = q.eq("products.company_id", companyId);
    const batch = unwrap(
      await q.order("godown_id").order("product_id").range(offset, offset + PAGE - 1),
    ) as unknown as RawSizeStockRow[];

    for (const r of batch) {
      if (!r.products || !r.godowns) continue;
      collected.push({
        godownName: r.godowns.name,
        tileCode: r.products.tile_code,
        sizeId: r.products.size_id,
        sizeLabel: r.products.sizes?.label ?? "",
        qty: Number(r.qty),
        unit: r.products.stock_unit,
        piecesPerBox: r.products.pieces_per_box,
      });
    }
    onProgress?.(collected.length);
    if (batch.length < PAGE) break;
    offset += PAGE;
  }

  if (collected.length === 0) return 0;

  const sheets = buildSizeReportSheets(collected, sizeIds);
  const { Workbook } = await import("exceljs");
  const wb = new Workbook();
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
      : sizeIds.length > 0
        ? `${sizeIds.length}-sizes`
        : "all-sizes";
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `size-stock-${sizePart}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return collected.length;
}
