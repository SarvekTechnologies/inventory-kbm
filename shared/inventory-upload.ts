/**
 * Adding products and stock in bulk — shared by the "type in" form, the
 * Excel/CSV upload and their tests. Pure TypeScript, safe for browser and server.
 *
 * The database function `import_products` re-validates everything; checks
 * here exist so the admin sees every problem in the preview, before saving.
 *
 * Boxes: every tile has its own conversion (1 box = N pieces). Only Boxes and
 * Loose pieces are needed: existing tiles use their saved conversion, and a
 * row may give one for a tile that has none yet. Sq. Ft. follows the tile's
 * saved box area, or its size (e.g. 2x4 ft = 8 sq ft a piece).
 * Total pieces = (boxes × pieces per box) + loose pieces.
 */

import { effectiveBoxSize, sqftForPieces, type BoxSize } from "./boxes";

export const STOCK_UNITS = ["piece", "sqft"] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];
export const UNIT_LABEL: Record<StockUnit, string> = { piece: "Piece", sqft: "Sq. Ft." };

/** Rows per database call (the SQL function accepts at most 500). */
export const SAVE_CHUNK = 500;
/** Largest file we accept in one go. */
export const MAX_UPLOAD_ROWS = 5000;

/** Same rule as the SQL `normalize_text`: lower-case, trimmed, single spaces. */
export function normalizeText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Sizes: "2 X 2", "2×2", "2*2" → "2x2". */
export function normalizeSize(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s*[x×*]\s*/gi, "x");
}

/** Accepts the many ways people write units. Returns null when unrecognised. */
export function parseUnit(value: string | null | undefined): StockUnit | null {
  const v = normalizeText(value).replace(/[.\s]/g, "");
  if (!v) return null;
  if (["piece", "pieces", "pc", "pcs", "nos", "no", "pis", "pec"].includes(v)) return "piece";
  if (["sqft", "sft", "sqfeet", "squarefeet", "squarefoot", "sqfoot", "ft2"].includes(v)) return "sqft";
  return null;
}

/** "1,200" → 1200; blank → null; anything else non-numeric → NaN. */
export function parseQuantity(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
  const text = String(value).trim().replace(/,/g, "");
  if (!text) return null;
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
}

/** One product line before saving (from the form or a file). */
export interface UploadRow {
  /** Row number shown to the user (the spreadsheet row, or 1, 2, 3… in the form). */
  row: number;
  company: string;
  size: string;
  tileCode: string;
  /** Whole boxes (optional). */
  boxes?: number | null;
  /** Loose quantity, in `unit` (pieces unless the unit is Sq. Ft.). */
  quantity: number | null;
  unit: StockUnit | null;
  /** Text as typed, to explain an unknown unit. */
  unitText?: string;
  godown: string;
  lowStock?: number | null;
  category?: string;
  sqftPerPiece?: number | null;
  /** Box size from the file/form: used for new tiles (and existing ones without a saved size). */
  piecesPerBox?: number | null;
  sqftPerBox?: number | null;
}

/** What we know about a tile that is already saved. */
export interface ExistingProduct extends BoxSize {
  /** For the "edit conversion" link in the preview. */
  id?: string;
  unit: StockUnit;
}

/** Quantities worked out for the preview. */
export interface RowCalc {
  /** Box size used, and where it came from. */
  piecesPerBox: number | null;
  sqftPerBox: number | null;
  boxSizeFrom: "saved" | "file" | null;
  /** Where the Sq. Ft. figure comes from: saved box area, the row, or the tile size. */
  sqftFrom: "saved" | "file" | "size" | "piece" | null;
  /** The row gave a different pieces per box than the one saved on the tile. */
  differs: number | null;
  /** Saved tile, for the "edit conversion" link. */
  productId: string | null;
  /** Total pieces = boxes × pieces per box + loose pieces (null for Sq. Ft. rows). */
  pieces: number | null;
  /** Area of the total, using this tile's own conversion (null if unknown). */
  sqft: number | null;
}

export type RowStatus = "new" | "add-stock" | "skip" | "error";

export interface CheckedRow extends UploadRow {
  status: RowStatus;
  /** Plain-English problems (errors) or notes (skip / add-stock). */
  messages: string[];
  calc: RowCalc;
}

export interface CheckContext {
  /** Existing names, normalised. */
  companies: Set<string>;
  sizes: Set<string>;
  godowns: Set<string>;
  categories: Set<string>;
  /** Existing products, keyed `${normalizeText(company)}|${normalizeText(tileCode)}`, with their saved box size. */
  existing: Map<string, ExistingProduct>;
  /** Create companies / sizes / categories that don't exist yet. */
  createMissing: boolean;
  /** What to do when the tile code already exists for that company. */
  onExisting: "skip" | "add_stock";
}

export const productKey = (company: string, tileCode: string) => `${normalizeText(company)}|${normalizeText(tileCode)}`;

const isWhole = (n: number) => Number.isInteger(n);
const given = (n: number | null | undefined): n is number => n !== null && n !== undefined;
const fmt = (n: number) => n.toLocaleString("en-IN");
const decimals = (n: number) => (String(n).split(".")[1] ?? "").length;

/**
 * Checks every row and decides what will happen to it. Never throws.
 * Rows are checked in order, so the first copy of a repeated tile code wins.
 */
export function checkRows(rows: UploadRow[], ctx: CheckContext): CheckedRow[] {
  const seen = new Map<string, number>();
  return rows.map((input) => {
    const row: UploadRow = { ...input, size: normalizeSize(input.size), tileCode: input.tileCode.trim(), company: input.company.trim() };
    const errors: string[] = [];
    const notes: string[] = [];

    if (!row.company) errors.push("Company is missing.");
    else if (!ctx.companies.has(normalizeText(row.company)) && !ctx.createMissing)
      errors.push(`Company "${row.company}" is not in the list. Add it first, or tick "Create new companies and sizes".`);

    if (!row.size) errors.push("Size is missing.");
    else if (!ctx.sizes.has(normalizeText(row.size)) && !ctx.createMissing)
      errors.push(`Size "${row.size}" is not in the list. Add it first, or tick "Create new companies and sizes".`);

    if (row.category && !ctx.categories.has(normalizeText(row.category)) && !ctx.createMissing)
      errors.push(`Category "${row.category}" is not in the list.`);

    if (!row.tileCode) errors.push("Tile code is missing.");
    else if (row.tileCode.length > 40) errors.push("Tile code is too long (40 characters at most).");

    if (row.unit === null) {
      errors.push(row.unitText ? `Unit "${row.unitText}" is not known. Use Piece or Sq. Ft.` : "Unit is missing.");
    }

    const qty = row.quantity;
    let qtyOk = true;
    if (qty !== null) {
      qtyOk = false;
      if (Number.isNaN(qty)) errors.push("Loose quantity must be a number.");
      else if (qty < 0) errors.push("Quantity can't be negative.");
      else if (row.unit === "piece" && !isWhole(qty)) errors.push("Pieces must be a whole number.");
      else if (row.unit === "sqft" && decimals(qty) > 3) errors.push("Sq. Ft. can have at most 3 decimal places.");
      else qtyOk = true;
    }
    const boxes = row.boxes ?? null;
    let boxesOk = true;
    if (boxes !== null) {
      boxesOk = false;
      if (Number.isNaN(boxes)) errors.push("Boxes must be a number.");
      else if (boxes < 0) errors.push("Boxes can't be negative.");
      else if (!isWhole(boxes)) errors.push("Boxes must be a whole number.");
      else boxesOk = true;
    }
    const hasStock = (qtyOk && (qty ?? 0) > 0) || (boxesOk && (boxes ?? 0) > 0);
    if (hasStock && !row.godown.trim()) errors.push("Choose the godown where this stock is kept.");
    else if (hasStock && !ctx.godowns.has(normalizeText(row.godown))) errors.push(`Godown "${row.godown}" is not in the list.`);

    // Box size typed in the row (only used where the tile has none saved).
    const filePpb = row.piecesPerBox ?? null;
    const fileSpb = row.sqftPerBox ?? null;
    if (given(filePpb) && (Number.isNaN(filePpb) || !isWhole(filePpb) || filePpb < 1 || filePpb > 10000))
      errors.push("Pieces per box must be a whole number from 1 to 10,000.");
    if (given(fileSpb) && (Number.isNaN(fileSpb) || fileSpb <= 0 || decimals(fileSpb) > 3))
      errors.push("Sq. Ft. per box must be more than 0 (at most 3 decimals).");
    if (given(fileSpb) && !given(filePpb)) errors.push("Enter pieces per box together with Sq. Ft. per box.");

    if (row.lowStock !== undefined && row.lowStock !== null && (Number.isNaN(row.lowStock) || row.lowStock < 0))
      errors.push("Low-stock alert must be 0 or more.");
    if (row.sqftPerPiece !== undefined && row.sqftPerPiece !== null && (Number.isNaN(row.sqftPerPiece) || row.sqftPerPiece <= 0))
      errors.push("Sq. Ft. per piece must be more than 0.");

    let status: RowStatus = "new";
    let saved: ExistingProduct | undefined;
    if (row.company && row.tileCode) {
      const key = productKey(row.company, row.tileCode);
      const first = seen.get(key);
      if (first !== undefined) {
        errors.push(`Same tile code as row ${first} for this company.`);
      } else {
        seen.set(key, row.row);
        saved = ctx.existing.get(key);
        if (saved) {
          if (ctx.onExisting === "add_stock" && hasStock) {
            status = "add-stock";
            notes.push("Already exists — the quantity will be added to its stock.");
          } else {
            status = "skip";
            notes.push("Already exists — it will be left unchanged.");
          }
        }
      }
    }

    // Which conversion applies: the tile's saved one always wins.
    const validFileSize = given(filePpb) && !Number.isNaN(filePpb) && isWhole(filePpb) && filePpb >= 1;
    const validFileSpb = given(fileSpb) && !Number.isNaN(fileSpb) && fileSpb > 0 ? fileSpb : null;
    const calc: RowCalc = {
      piecesPerBox: null,
      sqftPerBox: null,
      boxSizeFrom: null,
      sqftFrom: null,
      differs: null,
      productId: saved?.id ?? null,
      pieces: null,
      sqft: null,
    };
    let base: BoxSize = { piecesPerBox: null, sqftPerBox: null, sqftPerPiece: null };
    if (saved?.piecesPerBox) {
      base = saved;
      calc.boxSizeFrom = "saved";
      if (validFileSize && filePpb !== saved.piecesPerBox) {
        calc.differs = filePpb;
        notes.push(
          `Saved conversion is 1 box = ${saved.piecesPerBox} pcs; this row says ${fmt(filePpb)}. The saved one is used — edit the tile if the box has changed.`,
        );
      }
    } else if (validFileSize) {
      base = { piecesPerBox: filePpb, sqftPerBox: validFileSpb, sqftPerPiece: saved?.sqftPerPiece ?? null };
      calc.boxSizeFrom = "file";
      if (saved && status === "add-stock") notes.push("This conversion will be saved on the tile.");
    } else if (saved) {
      base = saved;
    }
    if (!base.sqftPerPiece && given(row.sqftPerPiece) && row.sqftPerPiece > 0) base = { ...base, sqftPerPiece: row.sqftPerPiece };

    if (boxesOk && (boxes ?? 0) > 0 && !base.piecesPerBox)
      errors.push(
        saved
          ? "This tile has no box conversion yet (1 box = ? pieces). Set it on the tile page, add a Pieces per box column, or use loose pieces only."
          : "New tile: add its Pieces per box (1 box = ? pieces) to add stock in boxes, or use loose pieces only.",
      );

    // Sq. Ft.: saved box area → area in the row → worked out from the tile size.
    const eff = effectiveBoxSize(base, row.size);
    calc.piecesPerBox = eff.piecesPerBox;
    calc.sqftPerBox = eff.sqftPerBox;
    calc.sqftFrom = eff.sqftFrom === "saved" ? (calc.boxSizeFrom === "file" ? "file" : "saved") : eff.sqftFrom;
    const size: BoxSize = eff;
    const b = boxesOk ? (boxes ?? 0) : 0;
    const loose = qtyOk ? (qty ?? 0) : 0;
    if (row.unit === "sqft") {
      const boxArea = b > 0 ? (size.sqftPerBox ? b * size.sqftPerBox : size.piecesPerBox ? sqftForPieces(b * size.piecesPerBox, size) : null) : 0;
      calc.sqft = boxArea === null ? null : Math.round((boxArea + loose) * 1000) / 1000;
    } else {
      calc.pieces = b * (size.piecesPerBox ?? 0) + loose;
      calc.sqft = sqftForPieces(calc.pieces, size);
    }

    if (errors.length) return { ...row, status: "error", messages: errors, calc };
    return { ...row, status, messages: notes, calc };
  });
}

export interface CheckSummary {
  total: number;
  new: number;
  addStock: number;
  skip: number;
  error: number;
}

export function summarize(rows: CheckedRow[]): CheckSummary {
  const s: CheckSummary = { total: rows.length, new: 0, addStock: 0, skip: 0, error: 0 };
  for (const r of rows) {
    if (r.status === "new") s.new++;
    else if (r.status === "add-stock") s.addStock++;
    else if (r.status === "skip") s.skip++;
    else s.error++;
  }
  return s;
}

/** Payload for the SQL function `import_products` (only rows that will be saved). */
export function toImportPayload(rows: CheckedRow[]) {
  return rows
    .filter((r) => r.status === "new" || r.status === "add-stock")
    .map((r) => ({
      row: r.row,
      company: r.company,
      size: r.size,
      tile_code: r.tileCode,
      unit: r.unit,
      boxes: r.boxes ?? 0,
      quantity: r.quantity ?? 0,
      godown: r.godown,
      category: r.category || null,
      low_stock_threshold: r.lowStock ?? null,
      sqft_per_piece: r.sqftPerPiece ?? null,
      pieces_per_box: r.piecesPerBox ?? null,
      // A new conversion from this row is saved with its Sq. Ft. (from the row, or worked out from the size).
      sqft_per_box: r.sqftPerBox ?? (r.calc.boxSizeFrom === "file" && r.calc.sqftFrom === "size" ? r.calc.sqftPerBox : null),
    }));
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ── Files ────────────────────────────────────────────────────────────────

/** Column headers we recognise (compared after normalising). */
export const COLUMN_ALIASES = {
  company: ["company", "company name", "brand", "make"],
  size: ["size", "tile size"],
  tileCode: ["tile code", "code", "design", "design no", "design code", "item code", "product code", "tilecode"],
  boxes: ["boxes", "box", "no of boxes", "box qty", "boxes qty", "total boxes", "cartons", "ctn"],
  quantity: ["loose pieces", "loose", "loose pcs", "loose qty", "pieces", "pcs", "quantity", "qty", "stock", "opening stock", "quantity to add"],
  unit: ["unit", "uom"],
  godown: ["godown", "warehouse", "location"],
  lowStock: ["low stock alert", "low stock", "minimum stock", "min stock", "reorder level"],
  category: ["category", "type"],
  sqftPerPiece: ["sq ft per piece", "sqft per piece", "sq. ft. per piece", "sft per piece", "area per piece"],
  piecesPerBox: ["pieces per box", "pcs per box", "pieces/box", "pcs/box", "pc per box", "box packing", "packing"],
  sqftPerBox: ["sq ft per box", "sqft per box", "sft per box", "sq ft/box", "sqft/box", "coverage per box", "area per box"],
} as const;

export type UploadColumn = keyof typeof COLUMN_ALIASES;

/** Template header order (also used for the downloadable template). */
export const TEMPLATE_HEADERS: Record<UploadColumn, string> = {
  company: "Company",
  size: "Size",
  tileCode: "Tile code",
  boxes: "Boxes",
  quantity: "Loose pieces",
  unit: "Unit",
  godown: "Godown",
  piecesPerBox: "Pieces per box",
  sqftPerBox: "Sq ft per box",
  lowStock: "Low stock alert",
  category: "Category",
  sqftPerPiece: "Sq ft per piece",
};

const headerKey = (h: string) => normalizeText(h).replace(/[._]/g, " ").replace(/\s+/g, " ").trim();

/** Finds which column holds what. Unknown columns are ignored. */
export function mapColumns(headers: string[]): Partial<Record<UploadColumn, number>> {
  const map: Partial<Record<UploadColumn, number>> = {};
  headers.forEach((h, index) => {
    const key = headerKey(h);
    for (const [column, aliases] of Object.entries(COLUMN_ALIASES) as [UploadColumn, readonly string[]][]) {
      if (map[column] === undefined && aliases.includes(key)) map[column] = index;
    }
  });
  return map;
}

export interface FileDefaults {
  company: string;
  size: string;
  godown: string;
  unit: StockUnit;
}

export interface ParsedFile {
  rows: UploadRow[];
  /** Problems with the file as a whole (missing columns, too many rows). */
  problems: string[];
  columns: Partial<Record<UploadColumn, number>>;
}

/**
 * Turns a table (first row = headers) into upload rows. Empty cells fall
 * back to the defaults chosen on screen, so a file can contain just
 * "Tile code" and "Quantity" when the company and size are picked once.
 * `firstRowNumber` is the sheet row number of the first data row (2 for a normal sheet).
 */
export function rowsFromTable(table: unknown[][], defaults: FileDefaults, firstRowNumber = 2): ParsedFile {
  const problems: string[] = [];
  const [headerRow, ...body] = table;
  const columns = mapColumns((headerRow ?? []).map((h) => String(h ?? "")));
  if (columns.tileCode === undefined) problems.push('The file needs a "Tile code" column.');
  if (columns.company === undefined && !defaults.company) problems.push('Add a "Company" column, or choose a company above for all rows.');
  if (columns.size === undefined && !defaults.size) problems.push('Add a "Size" column, or choose a size above for all rows.');

  const cell = (r: unknown[], c: UploadColumn) => {
    const i = columns[c];
    const v = i === undefined ? undefined : r[i];
    return v === null || v === undefined ? "" : String(v).trim();
  };
  const optionalNumber = (r: unknown[], c: UploadColumn) => {
    const q = parseQuantity(cell(r, c));
    return q;
  };

  const rows: UploadRow[] = [];
  body.forEach((r, index) => {
    if (!r || r.every((v) => v === null || v === undefined || String(v).trim() === "")) return; // blank line
    const unitText = cell(r, "unit");
    rows.push({
      row: firstRowNumber + index,
      company: cell(r, "company") || defaults.company,
      size: cell(r, "size") || defaults.size,
      tileCode: cell(r, "tileCode"),
      boxes: columns.boxes === undefined ? null : parseQuantity(r[columns.boxes] as unknown),
      quantity: parseQuantity(columns.quantity === undefined ? null : (r[columns.quantity] as unknown)),
      unit: unitText ? parseUnit(unitText) : defaults.unit,
      unitText: unitText || undefined,
      godown: cell(r, "godown") || defaults.godown,
      lowStock: optionalNumber(r, "lowStock"),
      category: cell(r, "category") || undefined,
      sqftPerPiece: optionalNumber(r, "sqftPerPiece"),
      piecesPerBox: optionalNumber(r, "piecesPerBox"),
      sqftPerBox: optionalNumber(r, "sqftPerBox"),
    });
  });
  if (rows.length > MAX_UPLOAD_ROWS) problems.push(`The file has ${rows.length} rows. Upload at most ${MAX_UPLOAD_ROWS} at a time.`);
  if (!rows.length && !problems.length) problems.push("The file has no rows to add.");
  return { rows, problems, columns };
}

/** Minimal CSV reader: commas or semicolons, quoted fields, "" escapes, CRLF. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Lines pasted into the "type in" form: each line is a tile code, optionally
 * followed by a quantity (tab, comma or spaces between), e.g. copied from Excel.
 */
export function parsePastedLines(text: string): { tileCode: string; quantity: number | null }[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t|,|\s{2,}|\s+(?=[\d.,]+$)/).map((p) => p.trim()).filter(Boolean);
      const [code = "", qty] = parts;
      return { tileCode: code, quantity: qty === undefined ? null : parseQuantity(qty) };
    });
}
