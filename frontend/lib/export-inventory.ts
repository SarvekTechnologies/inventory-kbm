"use client";

import { fetchProductPage } from "@/frontend/queries/inventory";
import { effectiveBoxSize, splitBoxes, sqftForPieces } from "@/shared/boxes";
import { EMPTY_PRODUCT_FILTERS, UNIT_LABEL, type ProductFilters } from "@/shared/catalog";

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
    { header: "Unit", key: "unit", width: 9 },
    { header: "In godowns", key: "qty", width: 12 },
    { header: "Damaged", key: "damaged", width: 10 },
    { header: "On display", key: "display", width: 11 },
    { header: "Total stock", key: "physical", width: 12 },
    { header: "Pieces per box", key: "ppb", width: 14 },
    { header: "Sq ft per box", key: "spb", width: 13 },
    { header: "Boxes", key: "boxes", width: 10 },
    { header: "Loose pieces", key: "loose", width: 12 },
    { header: "Sq ft", key: "sqft", width: 12 },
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
        sqft: p.unit === "sqft" ? p.totalQty : (sqftForPieces(p.totalQty, effectiveBoxSize(p, p.sizeLabel)) ?? ""),
        company: p.companyName,
        code: p.tileCode,
        size: p.sizeLabel,
        category: p.categoryName ?? "",
        unit: UNIT_LABEL[p.unit],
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
