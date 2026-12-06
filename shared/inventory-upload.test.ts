import { describe, expect, it } from "vitest";
import {
  checkRows,
  chunk,
  mapColumns,
  normalizeSize,
  parseCsv,
  parsePastedLines,
  parseQuantity,
  parseUnit,
  rowsFromTable,
  summarize,
  toImportPayload,
  type CheckContext,
  type UploadRow,
} from "@/shared/inventory-upload";

const ctx = (over: Partial<CheckContext> = {}): CheckContext => ({
  companies: new Set(["atom", "kajaria"]),
  sizes: new Set(["2x2", "2x4"]),
  godowns: new Set(["main"]),
  categories: new Set(["floor"]),
  // AT100 is saved with 6 pieces per box (15.5 sq ft); AT200 has no box size yet.
  existing: new Map([
    ["atom|at100", { unit: "piece" as const, piecesPerBox: 6, sqftPerBox: 15.5, sqftPerPiece: 2.5833 }],
    ["atom|at200", { unit: "piece" as const, piecesPerBox: null, sqftPerBox: null, sqftPerPiece: null }],
  ]),
  createMissing: false,
  onExisting: "skip",
  ...over,
});

const row = (over: Partial<UploadRow> = {}): UploadRow => ({
  row: 1,
  company: "Atom",
  size: "2x2",
  tileCode: "AT101",
  quantity: 100,
  unit: "box",
  godown: "Main",
  // A typical new Box + Piece row with its own conversion.
  piecesPerBox: 4,
  sqftPerBox: 16,
  ...over,
});

describe("parsing helpers", () => {
  it("understands common unit spellings", () => {
    expect(["pcs", "Pieces", "NOS", "pc."].map(parseUnit)).toEqual(["piece", "piece", "piece", "piece"]);
    expect(["sqft", "Sq. Ft.", "SFT", "square feet"].map(parseUnit)).toEqual(["sqft", "sqft", "sqft", "sqft"]);
    expect(["box", "Boxes", "CTN"].map(parseUnit)).toEqual(["box", "box", "box"]);
    expect(["bag", "Bags", "bori"].map(parseUnit)).toEqual(["bag", "bag", "bag"]);
    expect(parseUnit("tin")).toBeNull();
    expect(parseUnit("")).toBeNull();
  });

  it("reads quantities with thousands separators and rejects text", () => {
    expect(parseQuantity("1,200")).toBe(1200);
    expect(parseQuantity(" 12.5 ")).toBe(12.5);
    expect(parseQuantity("")).toBeNull();
    expect(parseQuantity(null)).toBeNull();
    expect(parseQuantity("ten")).toBeNaN();
    expect(parseQuantity(7)).toBe(7);
  });

  it("normalises sizes", () => {
    expect(["2 X 2", "2×2", "2*2", " 2x2 "].map(normalizeSize)).toEqual(["2x2", "2x2", "2x2", "2x2"]);
  });

  it("splits into chunks", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("checkRows", () => {
  it("accepts a good row as new", () => {
    const [r] = checkRows([row()], ctx());
    expect(r?.status).toBe("new");
    expect(r?.messages).toEqual([]);
  });

  it("explains every problem in plain words", () => {
    const [r] = checkRows([row({ company: "Nobody", size: "9x9", tileCode: "", quantity: 1.5, unit: "piece", piecesPerBox: null, sqftPerBox: null })], ctx());
    expect(r?.status).toBe("error");
    expect(r?.messages).toEqual([
      'Company "Nobody" is not in the list. Add it first, or tick "Create new companies and sizes".',
      'Size "9x9" is not in the list. Add it first, or tick "Create new companies and sizes".',
      "Tile code is missing.",
      "Pieces must be a whole number.",
    ]);
  });

  it("allows unknown company/size when creating missing ones", () => {
    const [r] = checkRows([row({ company: "NewCo", size: "3x3" })], ctx({ createMissing: true }));
    expect(r?.status).toBe("new");
  });

  it("needs a known godown only when there is a quantity", () => {
    expect(checkRows([row({ quantity: 0, godown: "" })], ctx())[0]?.status).toBe("new");
    expect(checkRows([row({ quantity: null, godown: "" })], ctx())[0]?.status).toBe("new");
    expect(checkRows([row({ godown: "" })], ctx())[0]?.messages).toEqual(["Choose the godown where this stock is kept."]);
    expect(checkRows([row({ godown: "Nowhere" })], ctx())[0]?.messages).toEqual(['Godown "Nowhere" is not in the list.']);
  });

  it("reports unknown units with what was typed", () => {
    expect(checkRows([row({ unit: null, unitText: "tin" })], ctx())[0]?.messages).toEqual(['Unit "tin" is not known. Use Piece, Box or Bag.']);
  });

  it("refuses Sq. Ft. entry, and rejects negatives, halves and text", () => {
    expect(checkRows([row({ unit: "sqft", quantity: 12 })], ctx())[0]?.messages[0]).toMatch(/^Stock is not entered in Sq. Ft./);
    expect(checkRows([row({ quantity: -1 })], ctx())[0]?.messages).toEqual(["Loose pieces can't be negative."]);
    expect(checkRows([row({ quantity: Number.NaN })], ctx())[0]?.messages).toEqual(["Loose pieces must be a number."]);
    const bag = { unit: "bag" as const, piecesPerBox: null, sqftPerBox: null };
    expect(checkRows([row({ ...bag, quantity: 2.5 })], ctx())[0]?.messages).toEqual(["Bags must be a whole number."]);
  });

  it("catches the same tile code twice in one upload (ignoring case and spaces)", () => {
    const rows = checkRows([row({ row: 2 }), row({ row: 3, tileCode: " at101 ", company: "atom" })], ctx());
    expect(rows.map((r) => r.status)).toEqual(["new", "error"]);
    expect(rows[1]?.messages).toEqual(["Same tile code as row 2 for this company."]);
  });

  it("same tile code under different companies is fine", () => {
    const rows = checkRows([row(), row({ row: 2, company: "Kajaria" })], ctx());
    expect(rows.map((r) => r.status)).toEqual(["new", "new"]);
  });

  it("existing products are skipped, or get stock added when chosen", () => {
    expect(checkRows([row({ tileCode: "AT100" })], ctx())[0]?.status).toBe("skip");
    expect(checkRows([row({ tileCode: "AT100" })], ctx({ onExisting: "add_stock" }))[0]?.status).toBe("add-stock");
    // nothing to add → still skipped
    expect(checkRows([row({ tileCode: "AT100", quantity: 0 })], ctx({ onExisting: "add_stock" }))[0]?.status).toBe("skip");
  });

  it("summarises and only sends rows that will be saved", () => {
    const checked = checkRows(
      [row({ row: 1 }), row({ row: 2, tileCode: "AT100" }), row({ row: 3, tileCode: "" }), row({ row: 4, tileCode: "AT102", size: "2 X 4" })],
      ctx(),
    );
    expect(summarize(checked)).toEqual({ total: 4, new: 2, addStock: 0, skip: 1, error: 1 });
    const payload = toImportPayload(checked);
    expect(payload.map((p) => p.row)).toEqual([1, 4]);
    expect(payload[1]).toMatchObject({ company: "Atom", size: "2x4", tile_code: "AT102", unit: "box", quantity: 100, godown: "Main" });
  });
});

describe("boxes", () => {
  it("new tile: total = boxes x its own pieces per box + loose pieces, with its own sq ft", () => {
    const [r] = checkRows([row({ boxes: 10, quantity: 3, piecesPerBox: 5, sqftPerBox: 10 })], ctx());
    expect(r?.status).toBe("new");
    expect(r?.calc).toMatchObject({ piecesPerBox: 5, sqftPerBox: 10, boxSizeFrom: "file", sqftFrom: "file", pieces: 53, sqft: 106 });
  });

  it("each tile keeps its own conversion (no common one)", () => {
    const rows = checkRows(
      [
        row({ row: 1, tileCode: "A", boxes: 2, quantity: 0, piecesPerBox: 6, sqftPerBox: 15.5 }),
        row({ row: 2, tileCode: "B", boxes: 2, quantity: 0, piecesPerBox: 5, sqftPerBox: 10 }),
        row({ row: 3, tileCode: "C", boxes: 2, quantity: 0, piecesPerBox: 4, sqftPerBox: 16 }),
      ],
      ctx(),
    );
    expect(rows.map((r) => [r.calc.pieces, r.calc.sqft])).toEqual([
      [12, 31],
      [10, 20],
      [8, 32],
    ]);
  });

  it("new Box + Piece tile with loose pieces only is fine; Sq. Ft. follows the size", () => {
    const [r] = checkRows([row({ boxes: null, quantity: 7, piecesPerBox: 4, sqftPerBox: null })], ctx());
    expect(r?.status).toBe("new");
    // 2x2 ft = 4 sq ft a piece.
    expect(r?.calc).toMatchObject({ setup: "box_piece", pieces: 7, sqft: 28, sqftFrom: "size" });
  });

  it("Box without pieces per box is Box only: whole boxes, no loose pieces", () => {
    const [ok] = checkRows([row({ boxes: 2, quantity: null, piecesPerBox: null, sqftPerBox: 15 })], ctx());
    expect(ok?.status).toBe("new");
    expect(ok?.calc).toMatchObject({ setup: "box", stockUnit: "box", total: 2, pieces: null, sqft: 30 });
    expect(toImportPayload([ok!])[0]).toMatchObject({ unit: "box", boxes: 2, pieces_per_box: null, sqft_per_box: 15 });
    const [loose] = checkRows([row({ boxes: 2, piecesPerBox: null, sqftPerBox: null })], ctx());
    expect(loose?.messages).toEqual(["This row is Box only: enter whole boxes, no loose pieces."]);
  });

  it("with “Also count pieces” ticked, a new tile needs its pieces per box", () => {
    const [r] = checkRows([row({ boxes: 2, quantity: null, piecesPerBox: null, sqftPerBox: null, wantPieces: true })], ctx());
    expect(r?.messages[0]).toMatch(/^Enter pieces per box/);
  });

  it("Piece and Bag rows: no boxes and no conversion", () => {
    const none = { piecesPerBox: null, sqftPerBox: null };
    const [pc] = checkRows([row({ unit: "piece", quantity: 12, ...none })], ctx());
    expect(pc?.calc).toMatchObject({ setup: "piece", stockUnit: "piece", total: 12, piecesPerBox: null, sqft: null });
    const [bag] = checkRows([row({ unit: "bag", quantity: 30, ...none })], ctx());
    expect(bag?.calc).toMatchObject({ setup: "bag", stockUnit: "bag", total: 30 });
    expect(toImportPayload([bag!])[0]).toMatchObject({ unit: "bag", quantity: 30, pieces_per_box: null, sqft_per_box: null });
    expect(checkRows([row({ unit: "bag", boxes: 2, ...none })], ctx())[0]?.messages).toEqual(["This row is counted in bags, not boxes."]);
    expect(checkRows([row({ unit: "bag", piecesPerBox: 4, sqftPerBox: null })], ctx())[0]?.messages).toEqual([
      "Pieces per box and Sq. Ft. per box are only for Box products.",
    ]);
    expect(checkRows([row({ unit: "piece", piecesPerBox: 4 })], ctx())[0]?.messages[0]).toMatch(/^Unit says Piece, but the row has a box size/);
  });

  it("new tile with pieces per box but no area: Sq. Ft. is worked out from the size and saved", () => {
    const checked = checkRows([row({ size: "12x18", boxes: 2, quantity: 0, piecesPerBox: 6, sqftPerBox: null })], ctx({ sizes: new Set(["12x18"]) }));
    expect(checked[0]?.calc).toMatchObject({ sqftPerBox: 9, sqftFrom: "size", pieces: 12, sqft: 18 });
    expect(toImportPayload(checked)[0]).toMatchObject({ pieces_per_box: 6, sqft_per_box: 9 });
  });

  it("existing tile: Boxes + Loose pieces use the saved conversion automatically", () => {
    const [r] = checkRows([row({ tileCode: "AT100", boxes: 10, quantity: 3, piecesPerBox: null, sqftPerBox: null })], ctx({ onExisting: "add_stock" }));
    expect(r?.status).toBe("add-stock");
    expect(r?.calc).toMatchObject({ piecesPerBox: 6, boxSizeFrom: "saved", sqftFrom: "saved", pieces: 63, sqft: 162.75 });
    expect(r?.messages).toEqual(["Already exists — the quantity will be added to its stock."]);
  });

  it("a different conversion in the row is shown, but the saved one is used", () => {
    const [r] = checkRows([row({ tileCode: "AT100", boxes: 10, quantity: 3, piecesPerBox: 99, sqftPerBox: null })], ctx({ onExisting: "add_stock" }));
    expect(r?.calc).toMatchObject({ piecesPerBox: 6, differs: 99, pieces: 63 });
    expect(r?.messages[1]).toMatch(/^Saved conversion is 1 box = 6 pcs; this row says 99/);
  });

  it("existing Piece only tile keeps its unit: Box rows are refused, Piece is never switched on", () => {
    const none = { piecesPerBox: null, sqftPerBox: null };
    const add = ctx({ onExisting: "add_stock" });
    expect(checkRows([row({ tileCode: "AT200", boxes: 2, ...none })], add)[0]?.messages).toEqual(["AT200 is counted in pieces; this row says Box."]);
    expect(checkRows([row({ tileCode: "AT200", unit: "piece", boxes: null, ...none })], add)[0]?.status).toBe("add-stock");
    const [r] = checkRows([row({ tileCode: "AT200", boxes: 2, quantity: 1, piecesPerBox: 8, sqftPerBox: 16 })], add);
    expect(r?.status).toBe("error");
    expect(r?.calc.setup).toBe("piece");
  });

  it("existing Box + Piece tile takes Box or Piece rows", () => {
    const add = ctx({ onExisting: "add_stock" });
    const [r] = checkRows([row({ tileCode: "AT100", unit: "piece", boxes: null, quantity: 5, piecesPerBox: null, sqftPerBox: null })], add);
    expect(r?.status).toBe("add-stock");
    expect(r?.calc).toMatchObject({ setup: "box_piece", pieces: 5 });
  });

  it("boxes alone count as stock to add", () => {
    expect(checkRows([row({ tileCode: "AT100", boxes: 1, quantity: null })], ctx({ onExisting: "add_stock" }))[0]?.status).toBe("add-stock");
  });

  it("rejects half boxes and bad conversions", () => {
    expect(checkRows([row({ boxes: 1.5 })], ctx())[0]?.messages).toEqual(["Boxes must be a whole number."]);
    expect(checkRows([row({ piecesPerBox: 2.5 })], ctx())[0]?.messages).toContain("Pieces per box must be a whole number from 1 to 10,000.");
    expect(checkRows([row({ sqftPerBox: 0 })], ctx())[0]?.messages).toContain("Sq. Ft. per box must be more than 0 (at most 3 decimals).");
  });

  it("sends boxes and conversion to the database", () => {
    const payload = toImportPayload(checkRows([row({ boxes: 2, quantity: 1 })], ctx()));
    expect(payload[0]).toMatchObject({ boxes: 2, quantity: 1, pieces_per_box: 4, sqft_per_box: 16 });
  });

  it("reads a file with just Tile code, Boxes and Loose pieces", () => {
    const parsed = rowsFromTable(
      [
        ["Tile code", "Boxes", "Loose pieces"],
        ["X1", 10, 3],
      ],
      { company: "Atom", size: "2x4", godown: "Main", unit: "piece" },
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ tileCode: "X1", boxes: 10, quantity: 3, piecesPerBox: null, sqftPerBox: null });
  });
});

describe("files", () => {
  const defaults = { company: "", size: "", godown: "Main", unit: "piece" as const };

  it("maps headers by their usual names", () => {
    expect(mapColumns(["Company Name", "Design No", "QTY", "UOM", "Warehouse", "Tile Size"])).toEqual({
      company: 0, tileCode: 1, quantity: 2, unit: 3, godown: 4, size: 5,
    });
  });

  it("reads rows, keeps sheet row numbers and skips blank lines", () => {
    const parsed = rowsFromTable(
      [
        ["Company", "Size", "Tile code", "Quantity", "Unit"],
        ["Atom", "2x2", "AT101", 100, "pcs"],
        [null, "", "", ""],
        ["Atom", "2x2", "AT102", "1,500", "sq ft"],
      ],
      defaults,
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows.map((r) => [r.row, r.tileCode, r.quantity, r.unit, r.godown])).toEqual([
      [2, "AT101", 100, "piece", "Main"],
      [4, "AT102", 1500, "sqft", "Main"],
    ]);
  });

  it("uses the company and size chosen on screen for a two-column file", () => {
    const parsed = rowsFromTable([["Tile code", "Qty"], ["AT101", 10]], { ...defaults, company: "Atom", size: "2x2" });
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ company: "Atom", size: "2x2", tileCode: "AT101", quantity: 10, unit: "piece" });
  });

  it("explains missing columns", () => {
    expect(rowsFromTable([["Qty"], [1]], defaults).problems).toEqual([
      'The file needs a "Tile code" column.',
      'Add a "Company" column, or choose a company above for all rows.',
      'Add a "Size" column, or choose a size above for all rows.',
    ]);
    expect(rowsFromTable([["Tile code"]], { ...defaults, company: "A", size: "B" }).problems).toEqual(["The file has no rows to add."]);
  });

  it("parses CSV with quotes, commas inside quotes, semicolons and CRLF", () => {
    expect(parseCsv('Tile code,Qty\r\n"AT,101",5\r\n"Say ""hi""",6\n')).toEqual([
      ["Tile code", "Qty"],
      ["AT,101", "5"],
      ['Say "hi"', "6"],
    ]);
    expect(parseCsv("﻿a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("splits pasted lines into codes and quantities", () => {
    expect(parsePastedLines("AT101\t100\nAT102, 150\nAT 103   200\nAT104\n\n")).toEqual([
      { tileCode: "AT101", quantity: 100 },
      { tileCode: "AT102", quantity: 150 },
      { tileCode: "AT 103", quantity: 200 },
      { tileCode: "AT104", quantity: null },
    ]);
  });
});
