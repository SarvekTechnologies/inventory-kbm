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
  return loose ? `${plural(boxes, "box", "boxes")} + ${plural(loose, "pc", "pcs")}` : plural(boxes, "box", "boxes");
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
