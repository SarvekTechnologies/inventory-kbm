import { describe, expect, it } from "vitest";
import { describeBoxSize, formatBoxes, splitBoxes, sqftForPieces, sqftPerPieceFromBox, totalPieces } from "./boxes";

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
