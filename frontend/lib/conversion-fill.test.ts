import { describe, expect, it } from "vitest";
import { applyFirstToAll, copyFromAbove, editConversion, followFirst, parseLastConversion, type ConversionCells } from "./conversion-fill";

const row = (ppb = "", spb = "", own = false): ConversionCells & { id: number } => ({
  id: Math.random(),
  piecesPerBox: ppb,
  sqftPerBox: spb,
  convOwn: own,
  convTyped: own,
});

describe("conversion auto-fill", () => {
  it("copies row 1 to every following row", () => {
    const { rows, differing } = editConversion([row(), row(), row()], 0, { piecesPerBox: "6" });
    expect(rows.map((r) => r.piecesPerBox)).toEqual(["6", "6", "6"]);
    expect(rows[0]?.convTyped).toBe(true);
    expect(rows[1]?.convTyped).toBe(false);
    expect(differing).toBe(0);
  });

  it("keeps a row's own values and counts them as differing", () => {
    let rows = editConversion([row(), row(), row()], 0, { piecesPerBox: "6", sqftPerBox: "15.5" }).rows;
    rows = editConversion(rows, 2, { piecesPerBox: "4" }).rows;
    expect(rows[2]).toMatchObject({ piecesPerBox: "4", sqftPerBox: "15.5", convOwn: true });
    const next = editConversion(rows, 0, { piecesPerBox: "8" });
    expect(next.rows.map((r) => r.piecesPerBox)).toEqual(["8", "8", "4"]);
    expect(next.differing).toBe(1);
  });

  it("editing another row leaves the rest alone", () => {
    const rows = editConversion([row("6"), row("6"), row("6")], 1, { sqftPerBox: "20" }).rows;
    expect(rows.map((r) => r.sqftPerBox)).toEqual(["", "20", ""]);
  });

  it("apply to all makes every row follow row 1 again", () => {
    const rows = applyFirstToAll([row("8", "16"), row("4", "", true), row("8", "16")]);
    expect(rows.map((r) => [r.piecesPerBox, r.sqftPerBox, r.convOwn])).toEqual([
      ["8", "16", false],
      ["8", "16", false],
      ["8", "16", false],
    ]);
  });

  it("a new row copies the row above", () => {
    expect(copyFromAbove(row("6", "15.5"), 0)).toEqual({ piecesPerBox: "6", sqftPerBox: "15.5", convOwn: false, convTyped: false });
    expect(copyFromAbove(row("4", "", true), 3)).toMatchObject({ piecesPerBox: "4", convOwn: true, convTyped: false });
    expect(copyFromAbove(undefined, -1)).toMatchObject({ piecesPerBox: "", sqftPerBox: "" });
    expect(followFirst({ piecesPerBox: "5", sqftPerBox: "" })).toMatchObject({ piecesPerBox: "5", convOwn: false });
  });

  it("reads remembered values safely", () => {
    expect(parseLastConversion('{"piecesPerBox":"6","sqftPerBox":"15.5"}')).toEqual({ piecesPerBox: "6", sqftPerBox: "15.5" });
    expect(parseLastConversion('{"piecesPerBox":"","sqftPerBox":""}')).toBeNull();
    expect(parseLastConversion("not json")).toBeNull();
    expect(parseLastConversion(null)).toBeNull();
  });
});
