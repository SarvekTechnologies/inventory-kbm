"use client";

import { fetchProductPage } from "@/frontend/queries/inventory";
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
    { header: "Quantity", key: "qty", width: 12 },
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
      ws.addRow({
        company: p.companyName,
        code: p.tileCode,
        size: p.sizeLabel,
        category: p.categoryName ?? "",
        unit: UNIT_LABEL[p.unit],
        qty: p.totalQty,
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
