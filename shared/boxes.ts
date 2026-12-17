import { formatQty, type StockUnit } from "./units";

/**
 * Boxes ↔ pieces ↔ Sq. Ft. for one tile. Every tile has its own box size;
 * nothing here assumes a common one. Stock is stored in pieces (or Sq. Ft.
 * for tiles counted that way); boxes are only for entering and showing it.
 */

export interface BoxSize {
  piecesPerBox: number | null;
  /** Area of one full box, as printed on it. */
  sqftPerBox: number | null;
  /** Older per-piece conversion, used when the box area is not known. */
  sqftPerPiece: number | null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** (boxes × pieces per box) + loose pieces. */
export function totalPieces(boxes: number, loose: number, piecesPerBox: number | null): number {
  return (boxes > 0 && piecesPerBox ? boxes * piecesPerBox : 0) + loose;
}

/** 63 pieces at 6 per box → { boxes: 10, loose: 3 }. */
export function splitBoxes(pieces: number, piecesPerBox: number | null): { boxes: number; loose: number } {
  if (!piecesPerBox || pieces < 0) return { boxes: 0, loose: pieces };
  return { boxes: Math.floor(pieces / piecesPerBox), loose: pieces % piecesPerBox };
}

/** Sq. Ft. covered by a number of pieces, using this tile's own conversion. */
export function sqftForPieces(pieces: number, size: BoxSize): number | null {
  if (size.piecesPerBox && size.sqftPerBox) return round3((pieces * size.sqftPerBox) / size.piecesPerBox);
  if (size.sqftPerPiece) return round3(pieces * size.sqftPerPiece);
  return null;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** "10 boxes + 3 pcs", "10 boxes", "3 pcs", or "63 pieces" when the box size is unknown. */
export function formatBoxes(pieces: number, piecesPerBox: number | null): string {
  if (!piecesPerBox) return plural(pieces, "piece", "pieces");
  const { boxes, loose } = splitBoxes(pieces, piecesPerBox);
  if (!boxes) return plural(loose, "pc", "pcs");
  return formatBoxParts(boxes, loose);
}

/** Aggregate display from pre-split full boxes and loose pieces: "10 boxes + 3 pcs", "10 boxes", "3 pcs", or "". */
export function formatBoxParts(boxes: number, loose: number): string {
  if (boxes <= 0 && loose <= 0) return "";
  if (boxes <= 0) return plural(loose, "pc", "pcs");
  return loose > 0 ? `${plural(boxes, "box", "boxes")} + ${plural(loose, "pc", "pcs")}` : plural(boxes, "box", "boxes");
}

/** Stock in a product's own display unit: "10 boxes + 3 pcs" (Box + Piece), "12 pieces", "4 boxes", "30 bags". */
export function formatStockQty(qty: number, product: { unit: StockUnit; piecesPerBox: number | null }): string {
  return product.unit === "piece" && product.piecesPerBox ? formatBoxes(qty, product.piecesPerBox) : formatQty(qty, product.unit);
}

/**
 * Stock history display: prefers boxes over pieces (`0 boxes` instead of `0 pcs`,
 * whole multiples strictly as `X boxes`), falling back to remainder pieces only
 * when a partial box exists or box size is unknown.
 */
export function formatHistoryQty(qty: number, product: { unit: StockUnit; piecesPerBox: number | null }): string {
  if (product.unit === "box" || (product.unit === "piece" && product.piecesPerBox)) {
    const clean = round3(qty);
    if (clean === 0) return "0 boxes";
    if (product.unit === "box") return plural(clean, "box", "boxes");
    const { boxes, loose } = splitBoxes(clean, product.piecesPerBox);
    if (loose === 0) return plural(boxes, "box", "boxes");
    if (boxes === 0) return plural(round3(loose), "pc", "pcs");
    return formatBoxParts(boxes, round3(loose));
  }
  return formatQty(qty, product.unit);
}

/** Computes previous balance, delta, and ending balance from a stock movement row. */
export function movementBeforeAfter(qtyAfter: number, qtyChange: number): { before: number; change: number; after: number } {
  const after = round3(qtyAfter);
  const change = round3(qtyChange);
  const before = Math.max(0, round3(after - change));
  return { before, change, after };
}

/** "1 box = 6 pcs = 15.5 sq ft". */
export function describeBoxSize(piecesPerBox: number | null, sqftPerBox: number | null): string | null {
  if (!piecesPerBox) return null;
  const pcs = plural(piecesPerBox, "pc", "pcs");
  return sqftPerBox ? `1 box = ${pcs} = ${round3(sqftPerBox).toLocaleString("en-IN")} sq ft` : `1 box = ${pcs}`;
}

/** Per-piece area to keep the older conversion in step with a new box size. */
export function sqftPerPieceFromBox(piecesPerBox: number | null, sqftPerBox: number | null): number | null {
  return piecesPerBox && sqftPerBox ? Math.round((sqftPerBox / piecesPerBox) * 10000) / 10000 : null;
}

/**
 * Area of one piece worked out from the tile's size label, so Sq. Ft. stays
 * linked to the size: "2x4" → 8 (feet), "12x18" → 1.5 (inches),
 * "600x1200" → 7.75 (mm). Small numbers are read as feet, up to 100 as
 * inches, larger as millimetres. Null when the label isn't two numbers.
 */
export function sqftPerPieceFromSize(label: string | null | undefined): number | null {
  const m = (label ?? "").trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!(a > 0 && b > 0)) return null;
  const big = Math.max(a, b);
  const sqft = big <= 8 ? a * b : big <= 100 ? (a * b) / 144 : (a * b) / 92903.04;
  return Math.round(sqft * 10000) / 10000;
}

/** Sq. Ft. of one box from the size: pieces per box × area of one piece. */
export function sqftPerBoxFromSize(piecesPerBox: number | null, sizeLabel: string | null | undefined): number | null {
  const piece = sqftPerPieceFromSize(sizeLabel);
  return piecesPerBox && piece ? Math.round(piecesPerBox * piece * 1000) / 1000 : null;
}

/**
 * The tile's conversion with Sq. Ft. filled in from its size when no box
 * area is saved. `sqftFrom` says where the Sq. Ft. figure came from.
 */
export function effectiveBoxSize(
  size: BoxSize,
  sizeLabel: string | null | undefined,
): BoxSize & { sqftFrom: "saved" | "size" | "piece" | null } {
  if (size.sqftPerBox) return { ...size, sqftFrom: "saved" };
  const fromSize = sqftPerBoxFromSize(size.piecesPerBox, sizeLabel);
  if (fromSize) return { ...size, sqftPerBox: fromSize, sqftFrom: "size" };
  if (size.sqftPerPiece) return { ...size, sqftFrom: "piece" };
  const piece = sqftPerPieceFromSize(sizeLabel);
  return piece ? { ...size, sqftPerPiece: piece, sqftFrom: "size" } : { ...size, sqftFrom: null };
}

/** Sq. Ft. covered by a stock quantity (information only): pieces use the box/piece area, whole boxes the box area. */
export function sqftForStock(qty: number, p: BoxSize & { unit: string }): number | null {
  if (p.unit === "piece") return sqftForPieces(qty, p);
  if (p.unit === "box") return p.sqftPerBox ? round3(qty * p.sqftPerBox) : null;
  if (p.unit === "sqft") return qty;
  return null;
}

/** "Box + Piece · 1 box = 6 pcs = 15.5 sq ft", "Box only · 1 box = 12 sq ft", "Bag only", "Piece only". */
export function describeUnitSetup(p: BoxSize & { unit: string }): string {
  if (p.unit === "piece" && p.piecesPerBox) return `Box + Piece · ${describeBoxSize(p.piecesPerBox, p.sqftPerBox)}`;
  if (p.unit === "piece") return "Piece only";
  if (p.unit === "box") return p.sqftPerBox ? `Box only · 1 box = ${round3(p.sqftPerBox).toLocaleString("en-IN")} sq ft` : "Box only";
  if (p.unit === "bag") return "Bag only";
  return "Sq. Ft. (old)";
}
