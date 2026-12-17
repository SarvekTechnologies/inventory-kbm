import { describe, expect, it } from "vitest";
import {
  describeBoxSize,
  effectiveBoxSize,
  formatBoxParts,
  formatBoxes,
  formatHistoryQty,
  formatStockQty,
  movementBeforeAfter,
  splitBoxes,
  sqftForPieces,
  sqftPerBoxFromSize,
  sqftPerPieceFromBox,
  sqftPerPieceFromSize,
  totalPieces,
} from "./boxes";

describe("boxes", () => {
  it("total pieces = boxes x pieces per box + loose", () => {
    expect(totalPieces(10, 3, 6)).toBe(63);
    expect(totalPieces(0, 3, 6)).toBe(3);
    expect(totalPieces(2, 1, null)).toBe(1);
  });
  it("splits pieces back into boxes", () => {
    expect(splitBoxes(63, 6)).toEqual({ boxes: 10, loose: 3 });
    expect(splitBoxes(63, null)).toEqual({ boxes: 0, loose: 63 });
  });
  it("formats for people", () => {
    expect(formatBoxes(63, 6)).toBe("10 boxes + 3 pcs");
    expect(formatBoxes(60, 6)).toBe("10 boxes");
    expect(formatBoxes(6, 6)).toBe("1 box");
    expect(formatBoxes(5, 6)).toBe("5 pcs");
    expect(formatBoxes(1500, null)).toBe("1,500 pieces");
    expect(formatBoxParts(0, 0)).toBe("");
    expect(formatBoxParts(4, 2)).toBe("4 boxes + 2 pcs");
    expect(formatBoxParts(0, 1)).toBe("1 pc");
    expect(formatStockQty(23, { unit: "piece", piecesPerBox: 6 })).toBe("3 boxes + 5 pcs");
    expect(formatStockQty(12, { unit: "bag", piecesPerBox: null })).toBe("12 bags");
  });
  it("formats history quantities in boxes without raw pieces and computes before/after", () => {
    expect(formatHistoryQty(0, { unit: "piece", piecesPerBox: 6 })).toBe("0 boxes");
    expect(formatHistoryQty(60, { unit: "piece", piecesPerBox: 6 })).toBe("10 boxes");
    expect(formatHistoryQty(240, { unit: "piece", piecesPerBox: 6 })).toBe("40 boxes");
    expect(formatHistoryQty(63, { unit: "piece", piecesPerBox: 6 })).toBe("10 boxes + 3 pcs");
    expect(formatHistoryQty(12, { unit: "box", piecesPerBox: null })).toBe("12 boxes");
    expect(formatHistoryQty(8, { unit: "bag", piecesPerBox: null })).toBe("8 bags");
    expect(movementBeforeAfter(240, -60)).toEqual({ before: 300, change: -60, after: 240 });
    expect(movementBeforeAfter(120, 120)).toEqual({ before: 0, change: 120, after: 120 });
  });
  it("uses the tile's own box area for sq ft", () => {
    expect(sqftForPieces(6, { piecesPerBox: 6, sqftPerBox: 15.5, sqftPerPiece: 2.5833 })).toBe(15.5);
    expect(sqftForPieces(10, { piecesPerBox: null, sqftPerBox: null, sqftPerPiece: 2 })).toBe(20);
    expect(sqftForPieces(10, { piecesPerBox: null, sqftPerBox: null, sqftPerPiece: null })).toBeNull();
  });
  it("describes the box size", () => {
    expect(describeBoxSize(6, 15.5)).toBe("1 box = 6 pcs = 15.5 sq ft");
    expect(describeBoxSize(1, null)).toBe("1 box = 1 pc");
    expect(describeBoxSize(null, 10)).toBeNull();
    expect(sqftPerPieceFromBox(6, 15.5)).toBe(2.5833);
  });
});

describe("sq ft from the tile size", () => {
  it("reads feet, inches and millimetres", () => {
    expect(sqftPerPieceFromSize("2x4")).toBe(8);
    expect(sqftPerPieceFromSize("2 X 2")).toBe(4);
    expect(sqftPerPieceFromSize("12x18")).toBe(1.5);
    expect(sqftPerPieceFromSize("600x1200")).toBe(7.75);
    expect(sqftPerPieceFromSize("Large")).toBeNull();
  });
  it("box area = pieces per box x piece area", () => {
    expect(sqftPerBoxFromSize(6, "12x18")).toBe(9);
    expect(sqftPerBoxFromSize(null, "12x18")).toBeNull();
  });
  it("a saved box area wins; otherwise the size fills it in", () => {
    expect(effectiveBoxSize({ piecesPerBox: 6, sqftPerBox: 15.5, sqftPerPiece: null }, "2x4")).toMatchObject({ sqftPerBox: 15.5, sqftFrom: "saved" });
    expect(effectiveBoxSize({ piecesPerBox: 6, sqftPerBox: null, sqftPerPiece: null }, "12x18")).toMatchObject({ sqftPerBox: 9, sqftFrom: "size" });
    expect(effectiveBoxSize({ piecesPerBox: null, sqftPerBox: null, sqftPerPiece: null }, "2x2")).toMatchObject({ sqftPerPiece: 4, sqftFrom: "size" });
  });
});
