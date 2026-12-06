/**
 * Product units. Every product is counted one of four ways:
 *
 *   Setup        stock_unit  pieces_per_box  stock is kept in
 *   Piece only   piece       —               pieces
 *   Box + Piece  piece       N (1 box = N)   pieces, shown as boxes + loose pieces
 *   Box only     box         —               whole boxes
 *   Bag only     bag         —               whole bags
 *
 * Only Box can convert (to pieces), and only when the admin turned Piece on.
 * Sq. Ft. is information only; "sqft" remains in the type for old records.
 * The database (migration 19) enforces the same rules.
 */

export const ENTRY_UNITS = ["piece", "box", "bag"] as const;
/** Units stock can be typed in. */
export type EntryUnit = (typeof ENTRY_UNITS)[number];
/** Units stored in the database ("sqft" only on old records). */
export type StockUnit = EntryUnit | "sqft";

export const UNIT_LABEL: Record<StockUnit, string> = { piece: "Piece", box: "Box", bag: "Bag", sqft: "Sq. Ft." };

export type UnitSetup = "piece" | "box_piece" | "box" | "bag" | "sqft";

export const SETUP_LABEL: Record<UnitSetup, string> = {
  piece: "Piece only",
  box_piece: "Box + Piece",
  box: "Box only",
  bag: "Bag only",
  sqft: "Sq. Ft. (old)",
};

export function unitSetup(p: { unit: StockUnit; piecesPerBox: number | null }): UnitSetup {
  if (p.unit === "piece") return p.piecesPerBox ? "box_piece" : "piece";
  return p.unit;
}

/** Units the quantity of this product may be typed in. */
export function entryUnitsFor(p: { unit: StockUnit; piecesPerBox: number | null }): EntryUnit[] {
  const s = unitSetup(p);
  if (s === "box_piece") return ["box", "piece"];
  if (s === "sqft") return [];
  return [s];
}

/** Can a row / line typed in `unit` be used for a product with this setup? */
export function unitFits(unit: EntryUnit, setup: UnitSetup): boolean {
  if (setup === "box_piece") return unit === "box" || unit === "piece";
  return unit === setup;
}

const WORDS: Record<StockUnit, [string, string]> = {
  piece: ["piece", "pieces"],
  box: ["box", "boxes"],
  bag: ["bag", "bags"],
  sqft: ["Sq. Ft.", "Sq. Ft."],
};

/** "1 box", "3 boxes", "1 bag". */
export function unitWord(unit: StockUnit, n: number): string {
  return WORDS[unit][n === 1 ? 0 : 1];
}

/** "Pieces", "Boxes", "Bags" — for a quantity field's label. */
export function quantityLabel(unit: StockUnit): string {
  const w = WORDS[unit][1];
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** What the setup counts in, e.g. "boxes + pieces" (for messages). */
export function setupWords(setup: UnitSetup): string {
  return { piece: "pieces", box_piece: "boxes + pieces", box: "boxes", bag: "bags", sqft: "Sq. Ft." }[setup];
}

/** 1234.5 → "1,234.5" (Indian grouping), at most 3 decimals. */
export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);
}

/** "12 pieces", "3 boxes", "1 bag". */
export function formatQty(n: number, unit: StockUnit): string {
  return `${formatNumber(n)} ${unitWord(unit, n)}`;
}

/** Stored quantity → database fields for a setup chosen on screen. */
export function setupToColumns(setup: Exclude<UnitSetup, "sqft">, piecesPerBox: number | null) {
  return {
    stock_unit: (setup === "box_piece" ? "piece" : setup) as EntryUnit,
    pieces_per_box: setup === "box_piece" ? piecesPerBox : null,
  };
}

/**
 * A typed quantity: whole number for Piece, Box and Bag (Sq. Ft. at most 3
 * decimals, old records only). Returns the number, or a message.
 */
export function readQtyText(text: string, unit: StockUnit, opts: { allowZero?: boolean; max?: number } = {}): number | string {
  const clean = text.trim().replace(/,/g, "");
  if (!clean) return `Enter the number of ${WORDS[unit][1]}.`;
  if (!/^\d+(\.\d+)?$/.test(clean)) return "Enter a number.";
  const qty = Number(clean);
  if (qty < 0 || (qty === 0 && !opts.allowZero)) return "Enter a quantity greater than zero.";
  if (unit !== "sqft" && !Number.isInteger(qty)) return `${quantityLabel(unit)} must be a whole number.`;
  if (unit === "sqft" && (clean.split(".")[1]?.length ?? 0) > 3) return "At most 3 decimal places.";
  if (opts.max !== undefined && qty > opts.max) return `Only ${formatQty(opts.max, unit)} available.`;
  return qty;
}
