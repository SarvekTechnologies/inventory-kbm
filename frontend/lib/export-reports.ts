"use client";

import { fetchSearchInventoryPage } from "@/frontend/queries/inventory";
import {
  fetchGodownInventoryPage,
  fetchLowStockReportPage,
  type GodownInventoryRow,
  type GodownReportFilters,
  type LowStockReportFilters,
  type LowStockReportRow,
} from "@/frontend/queries/reports";
import { effectiveBoxSize, formatBoxParts, splitBoxes, sqftForStock } from "@/shared/boxes";
import { EMPTY_PRODUCT_FILTERS, formatQty, type ProductFilters } from "@/shared/catalog";
import { compareNatural } from "@/shared/normalize";
import { SETUP_LABEL, unitSetup, unitWord } from "@/shared/units";

export type ReportExportFormat = "xlsx" | "csv";
export type ReportExportKind = "company" | "size" | "godown" | "complete" | "low_stock";

export const EXPORT_BATCH_SIZE = 1000;
export const EXPORT_MAX_ROWS = 50_000;

export interface ExportColumn<T> {
  header: string;
  key: string;
  width?: number;
  value: (row: T) => string | number;
}

/** Neutralizes Excel/Sheets CSV formula injection on string cells. */
export function sanitizeCsvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsvContent<T>(columns: readonly ExportColumn<T>[], rows: readonly T[]): string {
  const headerLine = columns.map((c) => sanitizeCsvCell(c.header)).join(",");
  const dataLines = rows.map((row) => columns.map((c) => sanitizeCsvCell(c.value(row))).join(","));
  return `\uFEFF${[headerLine, ...dataLines].join("\r\n")}`;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

interface ExportSheet {
  name: string;
  columns: { header: string; key: string; width?: number }[];
  records: Record<string, string | number>[];
}

function makeSheet<T>(name: string, columns: readonly ExportColumn<T>[], rows: readonly T[]): ExportSheet {
  return {
    name,
    columns: columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 16 })),
    records: rows.map((row) => {
      const record: Record<string, string | number> = {};
      for (const col of columns) record[col.key] = col.value(row);
      return record;
    }),
  };
}

async function writeWorkbookAndDownload(filename: string, sheets: ExportSheet[]) {
  const { Workbook } = await import("exceljs");
  const wb = new Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    ws.columns = s.columns;
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    for (const record of s.records) {
      ws.addRow(record);
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerDownload(blob, filename);
}

function downloadCsv<T>(filename: string, columns: readonly ExportColumn<T>[], rows: readonly T[]) {
  const csv = buildCsvContent(columns, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  triggerDownload(blob, filename);
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

function formatTotalBoxesText(boxes: number | null, loose: number | null, unit: string): string | number {
  if (boxes === null) return "—";
  if (unit === "box") return boxes;
  if (!loose) return boxes;
  return formatBoxParts(boxes, loose) || 0;
}

function formatTotalStockText(qty: number, unit: "piece" | "box" | "bag" | "sqft", piecesPerBox: number | null): string {
  if (unit === "piece" && piecesPerBox) {
    return `${formatBoxParts(Math.floor(qty / piecesPerBox), qty % piecesPerBox) || "0 pcs"} (${formatQty(qty, "piece")})`;
  }
  return formatQty(qty, unit);
}

// ── A & B: Company-wise & Size-wise Full Exports ─────────────────────────

async function fetchAllProductReportRows(
  filters: Partial<ProductFilters>,
  onProgress?: (rows: number) => void,
) {
  const f: ProductFilters = { ...EMPTY_PRODUCT_FILTERS, ...filters };
  const collected = [];
  let offset = 0;

  while (collected.length < EXPORT_MAX_ROWS) {
    const page = await fetchSearchInventoryPage(f, offset, EXPORT_BATCH_SIZE);
    collected.push(...page.rows);
    onProgress?.(collected.length);
    if (page.nextOffset === null || page.rows.length === 0) break;
    offset = page.nextOffset;
  }

  return collected;
}

export async function exportCompanyWiseReport(
  filters: Partial<ProductFilters>,
  format: ReportExportFormat,
  onProgress?: (rows: number) => void,
): Promise<number> {
  const rows = await fetchAllProductReportRows(filters, onProgress);
  const hasGodown = Boolean(filters.godownId);

  const sorted = [...rows].sort(
    (a, b) =>
      compareNatural(a.companyName, b.companyName) ||
      compareNatural(a.tileCode, b.tileCode) ||
      compareNatural(a.sizeLabel, b.sizeLabel),
  );

  const mapped = sorted.map((p) => {
    const avail = hasGodown && p.godownQty !== undefined && p.godownQty !== null ? p.godownQty : p.totalQty;
    const isBoxed = p.unit === "box" || (p.unit === "piece" && p.piecesPerBox !== null);
    const split = p.unit === "piece" && p.piecesPerBox ? splitBoxes(avail, p.piecesPerBox) : null;
    const boxes = p.unit === "box" ? avail : split ? split.boxes : null;
    const loose = split ? split.loose : null;
    const sq = sqftForStock(avail, p.unit === "piece" ? { ...effectiveBoxSize(p, p.sizeLabel), unit: p.unit } : p);

    return {
      companyName: p.companyName,
      tileCode: p.tileCode,
      sizeLabel: p.sizeLabel,
      categoryName: p.categoryName ?? "",
      setup: SETUP_LABEL[unitSetup(p)],
      piecesPerBox: p.piecesPerBox ?? "",
      totalBoxes: isBoxed ? formatTotalBoxesText(boxes, loose, p.unit) : "—",
      loosePieces: loose ?? (p.unit === "piece" && !p.piecesPerBox ? avail : ""),
      totalAvailable: formatTotalStockText(avail, p.unit, p.piecesPerBox),
      rawQty: avail,
      unit: unitWord(p.unit, 2),
      sqft: sq ?? "",
      isLow: p.isLowStock ? "Yes" : "",
    };
  });

  const columns: ExportColumn<(typeof mapped)[number]>[] = [
    { header: "Company Name", key: "companyName", width: 22, value: (r) => r.companyName },
    { header: "Product / Tile Code", key: "tileCode", width: 20, value: (r) => r.tileCode },
    { header: "Size", key: "sizeLabel", width: 12, value: (r) => r.sizeLabel },
    { header: "Category", key: "categoryName", width: 16, value: (r) => r.categoryName },
    { header: "Unit Setup", key: "setup", width: 14, value: (r) => r.setup },
    { header: "Pieces / Box", key: "piecesPerBox", width: 13, value: (r) => r.piecesPerBox },
    { header: "Total Boxes", key: "totalBoxes", width: 18, value: (r) => r.totalBoxes },
    { header: "Loose / Single Pcs", key: "loosePieces", width: 16, value: (r) => r.loosePieces },
    { header: "Total Available Quantity", key: "totalAvailable", width: 26, value: (r) => r.totalAvailable },
    { header: "Numeric Qty", key: "rawQty", width: 13, value: (r) => r.rawQty },
    { header: "Unit", key: "unit", width: 10, value: (r) => r.unit },
    { header: "Sq. Ft. (Info)", key: "sqft", width: 13, value: (r) => r.sqft },
    { header: "Low Stock?", key: "isLow", width: 11, value: (r) => r.isLow },
  ];

  const filename = `company-wise-inventory-${dateStamp()}.${format}`;
  if (format === "csv") {
    downloadCsv(filename, columns, mapped);
  } else {
    // Build Company Summary sheet
    const summaryMap = new Map<
      string,
      { companyName: string; products: number; boxes: number; loose: number; singlePcs: number; bags: number; sqft: number }
    >();
    for (const p of sorted) {
      const avail = hasGodown && p.godownQty !== undefined && p.godownQty !== null ? p.godownQty : p.totalQty;
      const cur = summaryMap.get(p.companyId) ?? {
        companyName: p.companyName,
        products: 0,
        boxes: 0,
        loose: 0,
        singlePcs: 0,
        bags: 0,
        sqft: 0,
      };
      cur.products += 1;
      if (p.unit === "box") cur.boxes += avail;
      else if (p.unit === "piece" && p.piecesPerBox) {
        cur.boxes += Math.floor(avail / p.piecesPerBox);
        cur.loose += avail % p.piecesPerBox;
      } else if (p.unit === "piece") cur.singlePcs += avail;
      else if (p.unit === "bag") cur.bags += avail;
      const sq = sqftForStock(avail, p.unit === "piece" ? { ...effectiveBoxSize(p, p.sizeLabel), unit: p.unit } : p);
      if (sq) cur.sqft = Math.round((cur.sqft + sq) * 1000) / 1000;
      summaryMap.set(p.companyId, cur);
    }
    const summaryRows = [...summaryMap.values()].sort((a, b) => compareNatural(a.companyName, b.companyName));
    const summaryCols: ExportColumn<(typeof summaryRows)[number]>[] = [
      { header: "Company Name", key: "companyName", width: 24, value: (r) => r.companyName },
      { header: "Products", key: "products", width: 11, value: (r) => r.products },
      { header: "Full Boxes", key: "boxes", width: 13, value: (r) => r.boxes },
      { header: "Loose Pieces", key: "loose", width: 13, value: (r) => r.loose },
      { header: "Single Pieces", key: "singlePcs", width: 14, value: (r) => r.singlePcs },
      { header: "Bags", key: "bags", width: 11, value: (r) => r.bags },
      { header: "Sq. Ft. (Info)", key: "sqft", width: 14, value: (r) => r.sqft },
    ];
    await writeWorkbookAndDownload(filename, [
      makeSheet("Company-wise Inventory", columns, mapped),
      makeSheet("Company Totals", summaryCols, summaryRows),
    ]);
  }
  return mapped.length;
}

export async function exportSizeWiseReport(
  filters: Partial<ProductFilters>,
  format: ReportExportFormat,
  onProgress?: (rows: number) => void,
): Promise<number> {
  const rows = await fetchAllProductReportRows(filters, onProgress);
  const hasGodown = Boolean(filters.godownId);

  const sorted = [...rows].sort(
    (a, b) =>
      compareNatural(a.sizeLabel, b.sizeLabel) ||
      compareNatural(a.companyName, b.companyName) ||
      compareNatural(a.tileCode, b.tileCode),
  );

  const mapped = sorted.map((p) => {
    const avail = hasGodown && p.godownQty !== undefined && p.godownQty !== null ? p.godownQty : p.totalQty;
    const isBoxed = p.unit === "box" || (p.unit === "piece" && p.piecesPerBox !== null);
    const split = p.unit === "piece" && p.piecesPerBox ? splitBoxes(avail, p.piecesPerBox) : null;
    const boxes = p.unit === "box" ? avail : split ? split.boxes : null;
    const loose = split ? split.loose : null;
    const sq = sqftForStock(avail, p.unit === "piece" ? { ...effectiveBoxSize(p, p.sizeLabel), unit: p.unit } : p);

    return {
      sizeLabel: p.sizeLabel,
      companyName: p.companyName,
      tileCode: p.tileCode,
      categoryName: p.categoryName ?? "",
      setup: SETUP_LABEL[unitSetup(p)],
      totalBoxes: isBoxed ? formatTotalBoxesText(boxes, loose, p.unit) : "—",
      loosePieces: loose ?? (p.unit === "piece" && !p.piecesPerBox ? avail : ""),
      totalQuantity: formatTotalStockText(avail, p.unit, p.piecesPerBox),
      rawQty: avail,
      unit: unitWord(p.unit, 2),
      sqft: sq ?? "",
    };
  });

  const columns: ExportColumn<(typeof mapped)[number]>[] = [
    { header: "Tile Size", key: "sizeLabel", width: 14, value: (r) => r.sizeLabel },
    { header: "Company Name", key: "companyName", width: 22, value: (r) => r.companyName },
    { header: "Product / Tile Code", key: "tileCode", width: 20, value: (r) => r.tileCode },
    { header: "Category", key: "categoryName", width: 16, value: (r) => r.categoryName },
    { header: "Unit Setup", key: "setup", width: 14, value: (r) => r.setup },
    { header: "Total Boxes", key: "totalBoxes", width: 18, value: (r) => r.totalBoxes },
    { header: "Loose / Single Pcs", key: "loosePieces", width: 16, value: (r) => r.loosePieces },
    { header: "Total Quantity", key: "totalQuantity", width: 26, value: (r) => r.totalQuantity },
    { header: "Numeric Qty", key: "rawQty", width: 13, value: (r) => r.rawQty },
    { header: "Unit", key: "unit", width: 10, value: (r) => r.unit },
    { header: "Sq. Ft. (Info)", key: "sqft", width: 13, value: (r) => r.sqft },
  ];

  const filename = `size-wise-inventory-${dateStamp()}.${format}`;
  if (format === "csv") {
    downloadCsv(filename, columns, mapped);
  } else {
    const sizeMap = new Map<
      string,
      { sizeLabel: string; products: number; boxes: number; loose: number; singlePcs: number; bags: number; sqft: number }
    >();
    for (const p of sorted) {
      const avail = hasGodown && p.godownQty !== undefined && p.godownQty !== null ? p.godownQty : p.totalQty;
      const cur = sizeMap.get(p.sizeId) ?? {
        sizeLabel: p.sizeLabel,
        products: 0,
        boxes: 0,
        loose: 0,
        singlePcs: 0,
        bags: 0,
        sqft: 0,
      };
      cur.products += 1;
      if (p.unit === "box") cur.boxes += avail;
      else if (p.unit === "piece" && p.piecesPerBox) {
        cur.boxes += Math.floor(avail / p.piecesPerBox);
        cur.loose += avail % p.piecesPerBox;
      } else if (p.unit === "piece") cur.singlePcs += avail;
      else if (p.unit === "bag") cur.bags += avail;
      const sq = sqftForStock(avail, p.unit === "piece" ? { ...effectiveBoxSize(p, p.sizeLabel), unit: p.unit } : p);
      if (sq) cur.sqft = Math.round((cur.sqft + sq) * 1000) / 1000;
      sizeMap.set(p.sizeId, cur);
    }
    const sizeRows = [...sizeMap.values()].sort((a, b) => compareNatural(a.sizeLabel, b.sizeLabel));
    const sizeCols: ExportColumn<(typeof sizeRows)[number]>[] = [
      { header: "Tile Size", key: "sizeLabel", width: 16, value: (r) => r.sizeLabel },
      { header: "Products", key: "products", width: 11, value: (r) => r.products },
      { header: "Full Boxes", key: "boxes", width: 13, value: (r) => r.boxes },
      { header: "Loose Pieces", key: "loose", width: 13, value: (r) => r.loose },
      { header: "Single Pieces", key: "singlePcs", width: 14, value: (r) => r.singlePcs },
      { header: "Bags", key: "bags", width: 11, value: (r) => r.bags },
      { header: "Sq. Ft. (Info)", key: "sqft", width: 14, value: (r) => r.sqft },
    ];
    await writeWorkbookAndDownload(filename, [
      makeSheet("Size-wise Inventory", columns, mapped),
      makeSheet("Size Totals", sizeCols, sizeRows),
    ]);
  }
  return mapped.length;
}

// ── C & D: Godown-wise & Complete Inventory Exports ──────────────────────

async function fetchAllGodownReportRows(
  filters: GodownReportFilters,
  onProgress?: (rows: number) => void,
): Promise<GodownInventoryRow[]> {
  const collected: GodownInventoryRow[] = [];
  let offset = 0;

  while (collected.length < EXPORT_MAX_ROWS) {
    const page = await fetchGodownInventoryPage(filters, offset, EXPORT_BATCH_SIZE);
    collected.push(...page.rows);
    onProgress?.(collected.length);
    if (page.rows.length < EXPORT_BATCH_SIZE || collected.length >= page.totalCount) break;
    offset += page.rows.length;
  }
  return collected;
}

export async function exportGodownWiseReport(
  filters: GodownReportFilters,
  format: ReportExportFormat,
  mode: "godown" | "complete" = "godown",
  onProgress?: (rows: number) => void,
): Promise<number> {
  const effectiveFilters: GodownReportFilters =
    mode === "complete" ? { ...filters, includeZero: true } : filters;
  const rows = await fetchAllGodownReportRows(effectiveFilters, onProgress);

  const sorted = [...rows].sort((a, b) =>
    mode === "complete"
      ? compareNatural(a.companyName, b.companyName) ||
        compareNatural(a.tileCode, b.tileCode) ||
        compareNatural(a.sizeLabel, b.sizeLabel) ||
        compareNatural(a.godownName, b.godownName)
      : compareNatural(a.godownName, b.godownName) ||
        compareNatural(a.companyName, b.companyName) ||
        compareNatural(a.sizeLabel, b.sizeLabel) ||
        compareNatural(a.tileCode, b.tileCode),
  );

  const mapped = sorted.map((r) => ({
    godownName: r.godownName,
    companyName: r.companyName,
    tileCode: r.tileCode,
    sizeLabel: r.sizeLabel,
    categoryName: r.categoryName ?? "",
    setup: SETUP_LABEL[unitSetup({ unit: r.unit, piecesPerBox: r.piecesPerBox })],
    piecesPerBox: r.piecesPerBox ?? "",
    totalBoxes: formatTotalBoxesText(r.boxes, r.loosePieces, r.unit),
    loosePieces: r.loosePieces ?? "",
    totalPieces: r.totalPieces ?? "",
    totalStockQty: formatTotalStockText(r.availableQty, r.unit, r.piecesPerBox),
    rawQty: r.availableQty,
    unit: unitWord(r.unit, 2),
    damagedQty: r.damagedQty > 0 ? formatTotalStockText(r.damagedQty, r.unit, r.piecesPerBox) : "",
    displayTotal: r.productDisplayTotal > 0 ? formatTotalStockText(r.productDisplayTotal, r.unit, r.piecesPerBox) : "",
    sqft: r.sqft || "",
  }));

  const columns: ExportColumn<(typeof mapped)[number]>[] =
    mode === "complete"
      ? [
          { header: "Company Name", key: "companyName", width: 22, value: (r) => r.companyName },
          { header: "Product / Tile Code", key: "tileCode", width: 20, value: (r) => r.tileCode },
          { header: "Size", key: "sizeLabel", width: 12, value: (r) => r.sizeLabel },
          { header: "Category", key: "categoryName", width: 16, value: (r) => r.categoryName },
          { header: "Godown Name", key: "godownName", width: 22, value: (r) => r.godownName },
          { header: "Unit Setup", key: "setup", width: 14, value: (r) => r.setup },
          { header: "Pieces / Box", key: "piecesPerBox", width: 13, value: (r) => r.piecesPerBox },
          { header: "Total Boxes", key: "totalBoxes", width: 18, value: (r) => r.totalBoxes },
          { header: "Total Pieces (if applicable)", key: "totalPieces", width: 22, value: (r) => r.totalPieces },
          { header: "Total Stock Quantity", key: "totalStockQty", width: 26, value: (r) => r.totalStockQty },
          { header: "Numeric Qty", key: "rawQty", width: 13, value: (r) => r.rawQty },
          { header: "Unit", key: "unit", width: 10, value: (r) => r.unit },
          { header: "Damaged (Godown)", key: "damagedQty", width: 18, value: (r) => r.damagedQty },
          { header: "On Display (Product)", key: "displayTotal", width: 20, value: (r) => r.displayTotal },
          { header: "Sq. Ft. (Info)", key: "sqft", width: 13, value: (r) => r.sqft },
        ]
      : [
          { header: "Godown Name", key: "godownName", width: 22, value: (r) => r.godownName },
          { header: "Company Name", key: "companyName", width: 22, value: (r) => r.companyName },
          { header: "Product Name / Tile Code", key: "tileCode", width: 22, value: (r) => r.tileCode },
          { header: "Size", key: "sizeLabel", width: 12, value: (r) => r.sizeLabel },
          { header: "Total Boxes", key: "totalBoxes", width: 18, value: (r) => r.totalBoxes },
          { header: "Total Pieces (if applicable)", key: "totalPieces", width: 22, value: (r) => r.totalPieces },
          { header: "Total Quantity", key: "totalStockQty", width: 26, value: (r) => r.totalStockQty },
          { header: "Numeric Qty", key: "rawQty", width: 13, value: (r) => r.rawQty },
          { header: "Unit", key: "unit", width: 10, value: (r) => r.unit },
          { header: "Damaged", key: "damagedQty", width: 18, value: (r) => r.damagedQty },
          { header: "Sq. Ft. (Info)", key: "sqft", width: 13, value: (r) => r.sqft },
        ];

  const filename = `${mode === "complete" ? "complete-inventory" : "godown-wise-inventory"}-${dateStamp()}.${format}`;
  if (format === "csv") {
    downloadCsv(filename, columns, mapped);
  } else {
    // Build Godown Totals summary sheet
    const gMap = new Map<
      string,
      { godownName: string; items: number; boxes: number; loose: number; singlePcs: number; bags: number; sqft: number }
    >();
    for (const r of sorted) {
      const cur = gMap.get(r.godownName) ?? {
        godownName: r.godownName,
        items: 0,
        boxes: 0,
        loose: 0,
        singlePcs: 0,
        bags: 0,
        sqft: 0,
      };
      cur.items += 1;
      if (r.boxes !== null) cur.boxes += r.boxes;
      if (r.loosePieces !== null) cur.loose += r.loosePieces;
      if (r.unit === "piece" && r.piecesPerBox === null) cur.singlePcs += r.availableQty;
      if (r.bags !== null) cur.bags += r.bags;
      cur.sqft = Math.round((cur.sqft + r.sqft) * 1000) / 1000;
      gMap.set(r.godownName, cur);
    }
    const gRows = [...gMap.values()].sort((a, b) => compareNatural(a.godownName, b.godownName));
    const gCols: ExportColumn<(typeof gRows)[number]>[] = [
      { header: "Godown Name", key: "godownName", width: 24, value: (r) => r.godownName },
      { header: "Entries", key: "items", width: 11, value: (r) => r.items },
      { header: "Full Boxes", key: "boxes", width: 13, value: (r) => r.boxes },
      { header: "Loose Pieces", key: "loose", width: 13, value: (r) => r.loose },
      { header: "Single Pieces", key: "singlePcs", width: 14, value: (r) => r.singlePcs },
      { header: "Bags", key: "bags", width: 11, value: (r) => r.bags },
      { header: "Sq. Ft. (Info)", key: "sqft", width: 14, value: (r) => r.sqft },
    ];
    await writeWorkbookAndDownload(filename, [
      makeSheet(mode === "complete" ? "Complete Inventory" : "Godown-wise Stock", columns, mapped),
      makeSheet("Godown Totals", gCols, gRows),
    ]);
  }
  return mapped.length;
}

// ── E: Low-Stock Report Full Export ──────────────────────────────────────

export async function exportLowStockReport(
  filters: LowStockReportFilters,
  format: ReportExportFormat,
  onProgress?: (rows: number) => void,
): Promise<number> {
  const collected: LowStockReportRow[] = [];
  let offset = 0;

  while (collected.length < EXPORT_MAX_ROWS) {
    const page = await fetchLowStockReportPage(filters, offset, EXPORT_BATCH_SIZE);
    collected.push(...page.rows);
    onProgress?.(collected.length);
    if (page.rows.length < EXPORT_BATCH_SIZE || collected.length >= page.totalCount) break;
    offset += page.rows.length;
  }

  const mapped = collected.map((r) => ({
    companyName: r.companyName,
    tileCode: r.tileCode,
    sizeLabel: r.sizeLabel,
    godownName: r.godownName,
    availableBoxes: formatTotalBoxesText(r.availableBoxes, r.availableLoosePieces, r.unit),
    availablePieces: r.availablePieces ?? "",
    totalAvailable: formatTotalStockText(r.availableQty, r.unit, r.piecesPerBox),
    threshold:
      filters.thresholdMode === "boxes"
        ? `${filters.maxBoxes} boxes`
        : r.effectiveThresholdBoxes !== null
          ? `${r.effectiveThresholdBoxes} boxes (${formatQty(r.lowStockThreshold, r.unit)})`
          : formatQty(r.lowStockThreshold, r.unit),
    godownBreakdown: r.godownBreakdown,
  }));

  const columns: ExportColumn<(typeof mapped)[number]>[] = [
    { header: "Company Name", key: "companyName", width: 22, value: (r) => r.companyName },
    { header: "Tile Code", key: "tileCode", width: 20, value: (r) => r.tileCode },
    { header: "Size", key: "sizeLabel", width: 12, value: (r) => r.sizeLabel },
    { header: "Godown Name", key: "godownName", width: 22, value: (r) => r.godownName },
    { header: "Available Boxes", key: "availableBoxes", width: 18, value: (r) => r.availableBoxes },
    { header: "Available Pieces", key: "availablePieces", width: 16, value: (r) => r.availablePieces },
    { header: "Total Available", key: "totalAvailable", width: 24, value: (r) => r.totalAvailable },
    { header: "Low-Stock Threshold", key: "threshold", width: 22, value: (r) => r.threshold },
    { header: "Godown Breakdown", key: "godownBreakdown", width: 32, value: (r) => r.godownBreakdown },
  ];

  const filename = `low-stock-report-${dateStamp()}.${format}`;
  if (format === "csv") {
    downloadCsv(filename, columns, mapped);
  } else {
    await writeWorkbookAndDownload(filename, [makeSheet("Low-Stock Report", columns, mapped)]);
  }
  return mapped.length;
}
