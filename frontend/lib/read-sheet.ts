"use client";

import { parseCsv, TEMPLATE_HEADERS, UNIT_LABEL } from "@/shared/inventory-upload";

/** Largest file accepted (a 5,000-row sheet is well under this). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

type CellValue = unknown;

/** ExcelJS cells can hold formulas, rich text, hyperlinks or dates; reduce each to plain text/number. */
function plain(value: CellValue): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const v = value as { result?: CellValue; richText?: { text: string }[]; text?: string; error?: string };
    if (v.richText) return v.richText.map((t) => t.text).join("");
    if ("result" in v) return plain(v.result);
    if (typeof v.text === "string") return v.text;
    if (v.error) return null;
  }
  return String(value);
}

/**
 * Reads the first sheet of an .xlsx file, or a .csv file, into rows of cells
 * (first row = headers). Runs in the browser; the file never leaves the device
 * until the checked rows are saved.
 */
export async function readTable(file: File): Promise<unknown[][]> {
  if (file.size > MAX_FILE_BYTES) throw new Error("This file is larger than 5 MB. Split it into smaller files.");
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || file.type === "text/csv") {
    return parseCsv(await file.text());
  }
  if (!name.endsWith(".xlsx")) {
    throw new Error(name.endsWith(".xls") ? "Old .xls files are not supported. In Excel, use File → Save As → Excel Workbook (.xlsx), or CSV." : "Choose an Excel (.xlsx) or CSV file.");
  }
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error("This Excel file could not be opened. Save it again in Excel and retry.");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("The Excel file has no sheets.");
  const rows: unknown[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const values = (row.values as CellValue[]).slice(1).map(plain); // ExcelJS rows are 1-based
    rows[rowNumber - 1] = values;
  });
  // Fill gaps left by completely empty rows so row numbers stay true to the sheet.
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

/** A ready-to-fill Excel template with two example rows and short instructions. */
export async function downloadTemplate(): Promise<void> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Products");
  const headers = Object.values(TEMPLATE_HEADERS);
  sheet.addRow(headers);
  // Same order as TEMPLATE_HEADERS. Each tile has its own box size.
  sheet.addRow(["Atom", "2x4", "AT101", 10, 3, UNIT_LABEL.piece, "Main Godown", 6, 15.5, 20, "Floor", null]);
  sheet.addRow(["Atom", "2x2", "AT102", 25, 0, UNIT_LABEL.piece, "Main Godown", 4, 16, 20, "Floor", null]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((col) => (col.width = 18));
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  const help = workbook.addWorksheet("How to fill");
  [
    ["Column", "What to write"],
    ["Company", "Company name as in the app, e.g. Atom. Leave empty to use the company chosen on screen."],
    ["Size", "e.g. 2x2 or 12x18. Leave empty to use the size chosen on screen."],
    ["Tile code", "Required. Each tile code only once per company."],
    ["Boxes", "Full boxes to add now. The tile's saved conversion is used: total pieces = Boxes x pieces per box + Loose pieces."],
    ["Loose pieces", "Extra pieces not in a full box (or Sq. Ft. if the unit is Sq. Ft.). Leave both empty to only add the tile."],
    ["Unit", "Piece or Sq. Ft."],
    ["Godown", "Where the stock is kept. Leave empty to use the godown chosen on screen."],
    ["Pieces per box", "Optional. Only for a tile that has no conversion yet (1 box = ? pieces). Saved tiles always use their own."],
    ["Sq ft per box", "Optional. Area of one box as printed on it. Left empty, it is worked out from the size (e.g. 2x4 ft = 8 sq ft a piece)."],
    ["Low stock alert", "Optional. Warn when stock falls to this number."],
    ["Category", "Optional, e.g. Floor or Wall."],
    ["Sq ft per piece", "Optional, older column. Worked out from the box size when left empty."],
    ["", "Only the first sheet is read. Delete the two example rows before uploading."],
  ].forEach((r) => help.addRow(r));
  help.getRow(1).font = { bold: true };
  help.getColumn(1).width = 18;
  help.getColumn(2).width = 90;

  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "kbm-products-template.xlsx";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
