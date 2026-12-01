import { z } from "zod";
import { normalizeText } from "./normalize";
import { UNITS, type Unit } from "./units";

/**
 * Excel product import: column definitions (template + auto-mapping), the
 * row shape sent to the server, and per-row results. The server validates
 * every row itself; nothing here is trusted on its own.
 */

export const IMPORT_COLUMNS = [
  { key: "tileCode", label: "Tile code", required: true, aliases: ["code", "item code", "design code"], example: "AT-4521" },
  { key: "name", label: "Product name", required: true, aliases: ["name", "product", "description name"], example: "Statuario Glossy" },
  { key: "company", label: "Company", required: true, aliases: ["brand", "manufacturer"], example: "Atom" },
  { key: "category", label: "Category", required: true, aliases: ["type"], example: "Floor Tiles" },
  { key: "size", label: "Size", required: true, aliases: ["tile size"], example: "2x2" },
  { key: "primaryUnit", label: "Primary unit", required: true, aliases: ["unit", "stock unit"], example: "box" },
  { key: "piecesPerBox", label: "Pieces per box", required: true, aliases: ["pcs per box", "pieces/box"], example: "4" },
  { key: "sqftPerBox", label: "Sq ft per box", required: true, aliases: ["sqft per box", "coverage", "sq ft/box"], example: "16" },
  { key: "alternativeUnits", label: "Other units", required: false, aliases: ["alternative units", "alt units"], example: "piece, sqft" },
  { key: "minStock", label: "Low-stock level", required: false, aliases: ["min stock", "minimum stock", "reorder level"], example: "5" },
  { key: "description", label: "Description", required: false, aliases: ["notes"], example: "" },
  { key: "openingGodown", label: "Opening stock godown code", required: false, aliases: ["godown", "godown code"], example: "MAIN" },
  { key: "openingBatch", label: "Opening stock batch", required: false, aliases: ["batch", "batch code"], example: "" },
  { key: "openingQty", label: "Opening stock qty", required: false, aliases: ["opening stock", "opening qty", "qty"], example: "10" },
  { key: "openingUnit", label: "Opening stock unit", required: false, aliases: ["opening unit"], example: "box" },
] as const;

export type ImportColumnKey = (typeof IMPORT_COLUMNS)[number]["key"];
export type ImportRow = Partial<Record<ImportColumnKey, string>>;

/** Guess which file header feeds each column (exact label or alias, case/space-insensitive). */
export function autoMapColumns(headers: string[]): Partial<Record<ImportColumnKey, number>> {
  const norm = headers.map((h) => normalizeText(String(h ?? "")).replace(/[*:]/g, "").trim());
  const map: Partial<Record<ImportColumnKey, number>> = {};
  for (const col of IMPORT_COLUMNS) {
    const names = [col.label, col.key, ...col.aliases].map((n) => normalizeText(n));
    const idx = norm.findIndex((h) => names.includes(h));
    if (idx >= 0 && !Object.values(map).includes(idx)) map[col.key] = idx;
  }
  return map;
}

export function parseUnit(v: string | undefined): Unit | null {
  const s = normalizeText(v ?? "").replace(/[\s.]/g, "");
  if (["box", "boxes", "bx"].includes(s)) return "box";
  if (["piece", "pieces", "pc", "pcs", "nos", "no"].includes(s)) return "piece";
  if (["sqft", "sqfeet", "squarefeet", "sft", "ft2"].includes(s)) return "sqft";
  return null;
}

export const MAX_IMPORT_ROWS = 5000;
export const IMPORT_CHUNK = 50;

const cell = z.string().max(500).optional();
export const importRowSchema = z.object(Object.fromEntries(IMPORT_COLUMNS.map((c) => [c.key, cell])) as Record<ImportColumnKey, typeof cell>);

export const validateImportInput = z.object({
  rows: z.array(importRowSchema).min(1).max(500),
  createMissing: z.boolean(),
});

export const startImportInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  totalRows: z.number().int().min(1).max(MAX_IMPORT_ROWS),
  createMissing: z.boolean(),
});

export const importChunkInput = z.object({
  startIndex: z.number().int().min(0).max(MAX_IMPORT_ROWS),
  rows: z.array(importRowSchema).min(1).max(IMPORT_CHUNK),
});

export type RowStatus = "ok" | "duplicate" | "error";

export interface RowResult {
  index: number;
  status: RowStatus;
  errors: string[];
  /** e.g. "Company 'Nitco' will be created" */
  notes: string[];
}

export interface ImportSummary {
  created: number;
  skipped: number;
  failed: number;
}

export { UNITS };
