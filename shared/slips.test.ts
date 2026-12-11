import { describe, expect, it } from "vitest";
import {
  attachmentKind,
  checkSlipLines,
  deductionSummary,
  draftToSummaryItem,
  isShortageList,
  normalizeVehicle,
  pickAdjacentWaitingSlip,
  selectAvailableGodowns,
  summarizeSlipQuantities,
  type SlipLineDraft,
} from "./slips";

function line(patch: Partial<SlipLineDraft> = {}): SlipLineDraft {
  return {
    key: Math.random().toString(36),
    productId: "p1",
    tileCode: "A1",
    companyName: "Atom",
    sizeLabel: "2x2",
    stockUnit: "piece",
    sqftPerPiece: null,
    godownId: "g1",
    qtyText: "10",
    unit: "piece",
    ...patch,
  };
}

describe("checkSlipLines", () => {
  it("accepts good lines and builds the payload", () => {
    const r = checkSlipLines([line(), line({ productId: "p2", qtyText: "1,200" })]);
    expect(r.errors.size).toBe(0);
    expect(r.payload).toEqual([
      { product_id: "p1", godown_id: "g1", qty: 10, unit: "piece" },
      { product_id: "p2", godown_id: "g1", qty: 1200, unit: "piece" },
    ]);
  });
  it.each([
    [{ godownId: "" }, "Choose the godown."],
    [{ qtyText: "" }, "Enter the quantity."],
    [{ qtyText: "ten" }, "Enter a number, e.g. 25."],
    [{ qtyText: "0" }, "Must be more than 0."],
    [{ qtyText: "2.5" }, "Pieces must be a whole number."],
    [{ unit: "bag" as const, stockUnit: "bag" as const, qtyText: "1.5" }, "Bags must be a whole number."],
    [{ unit: "piece" as const, stockUnit: "bag" as const }, "This item is counted in bags only."],
    [{ unit: "piece" as const, stockUnit: "box" as const }, "This item is counted in boxes only."],
    [{ unit: "box" as const, stockUnit: "piece" as const }, "This item is counted in pieces only."],
    [{ unit: "sqft" as const, stockUnit: "piece" as const, piecesPerBox: 6 }, "This item is counted in boxes + pieces only."],
  ])("explains a bad line %#", (patch, message) => {
    const l = line(patch);
    expect(checkSlipLines([l]).errors.get(l.key)).toBe(message);
  });
  it("takes whole boxes for Box only and bags for Bag", () => {
    const r = checkSlipLines([line({ unit: "box", stockUnit: "box", qtyText: "4" }), line({ productId: "p2", unit: "bag", stockUnit: "bag", qtyText: "12" })]);
    expect(r.errors.size).toBe(0);
    expect(r.payload.map((p) => [p.qty, p.unit])).toEqual([
      [4, "box"],
      [12, "bag"],
    ]);
  });
  it("flags the same tile and godown twice", () => {
    const second = line();
    const r = checkSlipLines([line(), second]);
    expect(r.errors.get(second.key)).toMatch(/already on the slip/);
  });
  it("limits a slip to 50 lines", () => {
    const many = Array.from({ length: 51 }, (_, i) => line({ productId: `p${i}` }));
    expect(checkSlipLines(many).errors.get("_form")).toMatch(/at most 50/);
  });
});

describe("boxed tiles on a slip", () => {
  it("total = boxes x this tile's pieces per box + loose pieces", () => {
    const r = checkSlipLines([
      line({ piecesPerBox: 6, boxesText: "10", qtyText: "3" }),
      line({ productId: "p2", piecesPerBox: 5, boxesText: "2", qtyText: "" }),
    ]);
    expect(r.errors.size).toBe(0);
    expect(r.payload.map((p) => p.qty)).toEqual([63, 10]);
  });
  it("needs boxes or loose pieces, and whole boxes", () => {
    const empty = line({ piecesPerBox: 6, boxesText: "", qtyText: "" });
    expect(checkSlipLines([empty]).errors.get(empty.key)).toBe("Enter boxes, loose pieces, or both.");
    const half = line({ piecesPerBox: 6, boxesText: "1.5", qtyText: "" });
    expect(checkSlipLines([half]).errors.get(half.key)).toBe("Boxes must be a whole number.");
  });
});

describe("helpers", () => {
  it("normalises vehicle numbers", () => {
    expect(normalizeVehicle("  rj14  ab 1234 ")).toBe("RJ14 AB 1234");
  });
  it("accepts photos and PDFs only", () => {
    expect(attachmentKind("image/jpeg")).toBe("image");
    expect(attachmentKind("application/pdf")).toBe("pdf");
    expect(attachmentKind("image/gif")).toBeNull();
  });
  it("recognises the shortage list from finalize", () => {
    expect(isShortageList([{ tile_code: "A1", needed: 5 }])).toBe(true);
    expect(isShortageList({})).toBe(false);
  });
});

describe("deductionSummary", () => {
  const base = { tileCode: "T1", godownName: "Main", stockUnit: "piece" as const, sqftPerPiece: 2, piecesPerBox: 4 };
  it("adds up lines for the same tile and godown and subtracts display", () => {
    const rows = deductionSummary(
      [
        { ...base, productId: "p", godownId: "g", qty: 5, unit: "piece" },
        { ...base, productId: "p", godownId: "g", qty: 1, unit: "box" },
      ],
      [{ productId: "p", godownId: "g", qty: 20, displayQty: 2 }],
    );
    expect(rows).toHaveLength(1);
    // 5 pieces + 1 box of 4 = 9 pieces
    expect(rows[0]).toMatchObject({ take: 9, available: 18, after: 9, short: false });
  });
  it("flags a shortage and treats a missing stock row as zero", () => {
    const rows = deductionSummary([{ ...base, productId: "p", godownId: "g2", qty: 3, unit: "piece" }], []);
    expect(rows[0]).toMatchObject({ take: 3, available: 0, after: -3, short: true });
  });
  it("Sq. Ft. and boxes without Piece turned on can't be converted", () => {
    const rows = deductionSummary([{ ...base, productId: "p", godownId: "g", qty: 3, unit: "sqft" }], []);
    expect(rows[0]).toMatchObject({ take: null, after: null, short: false });
    const noPieces = deductionSummary([{ ...base, piecesPerBox: null, productId: "p", godownId: "g", qty: 3, unit: "box" }], []);
    expect(noPieces[0]).toMatchObject({ take: null });
  });
  it("Box only and Bag are taken as they are", () => {
    const rows = deductionSummary([{ ...base, stockUnit: "box", piecesPerBox: null, productId: "p", godownId: "g", qty: 3, unit: "box" }], []);
    expect(rows[0]).toMatchObject({ take: 3, unit: "box" });
  });
});

describe("selectAvailableGodowns", () => {
  const godowns = [
    { id: "g1", name: "Main", status: "active" },
    { id: "g2", name: "East", status: "active" },
    { id: "g3", name: "Old", status: "inactive" },
  ];

  it("auto-selects when exactly one active godown has free stock", () => {
    const res = selectAvailableGodowns(godowns, [
      { godownId: "g1", qty: 10, displayQty: 10 }, // 0 free
      { godownId: "g2", qty: 8, displayQty: 2 },   // 6 free
      { godownId: "g3", qty: 5, displayQty: 0 },   // inactive
    ]);
    expect(res.autoSelectId).toBe("g2");
    expect(res.availableCount).toBe(1);
    expect(res.options).toEqual([{ id: "g2", name: "East", freeQty: 6 }]);
  });

  it("returns multiple choices without auto-selecting when >1 godown has free stock", () => {
    const res = selectAvailableGodowns(godowns, [
      { godownId: "g1", qty: 10, displayQty: 2 },
      { godownId: "g2", qty: 5, displayQty: 0 },
    ]);
    expect(res.autoSelectId).toBeNull();
    expect(res.availableCount).toBe(2);
    expect(res.options.map((o) => o.id)).toEqual(["g1", "g2"]);
  });

  it("preserves an already-selected godown on an existing line even if free stock is now 0", () => {
    const res = selectAvailableGodowns(godowns, [{ godownId: "g2", qty: 4, displayQty: 0 }], "g1");
    expect(res.autoSelectId).toBe("g2");
    expect(res.availableCount).toBe(1);
    expect(res.options[0]).toEqual({ id: "g1", name: "Main", freeQty: 0, unavailable: true });
    expect(res.options[1]).toEqual({ id: "g2", name: "East", freeQty: 4 });
  });
});

describe("summarizeSlipQuantities", () => {
  it("calculates total boxes and godown-wise breakdown across Box+Piece, Box-only, Bag, and Piece-only", () => {
    const g1Line1 = draftToSummaryItem(
      line({ godownId: "g1", piecesPerBox: 6, boxesText: "20", qtyText: "3" }), // 123 pcs -> 20 boxes + 3 pcs
      "g1",
      "Godown 1",
    );
    const g1Line2 = draftToSummaryItem(
      line({ godownId: "g1", stockUnit: "box", unit: "box", piecesPerBox: null, qtyText: "2" }), // 2 boxes
      "g1",
      "Godown 1",
    );
    const g2Line = draftToSummaryItem(
      line({ godownId: "g2", piecesPerBox: 4, boxesText: "56", qtyText: "" }), // 56 boxes
      "g2",
      "Godown 2",
    );
    const bagLine = draftToSummaryItem(
      line({ godownId: "g2", stockUnit: "bag", unit: "bag", piecesPerBox: null, qtyText: "5" }), // 5 bags
      "g2",
      "Godown 2",
    );

    const summary = summarizeSlipQuantities([g1Line1, g1Line2, g2Line, bagLine]);
    expect(summary.totalBoxes).toBe(78);
    expect(summary.totalLoosePieces).toBe(3);
    expect(summary.totalBags).toBe(5);
    expect(summary.byGodown).toEqual([
      { godownId: "g1", godownName: "Godown 1", boxes: 22, loosePieces: 3, singlePieces: 0, bags: 0, assigned: true },
      { godownId: "g2", godownName: "Godown 2", boxes: 56, loosePieces: 0, singlePieces: 0, bags: 5, assigned: true },
    ]);
  });

  it("places unassigned positive-quantity lines last and ignores empty lines", () => {
    const empty = draftToSummaryItem(line({ godownId: "g1", boxesText: "", qtyText: "" }), "g1", "Godown 1");
    const unassigned = draftToSummaryItem(line({ godownId: "", piecesPerBox: 5, boxesText: "4", qtyText: "" }), "", "");
    const summary = summarizeSlipQuantities([empty, unassigned]);
    expect(summary.totalBoxes).toBe(4);
    expect(summary.byGodown).toHaveLength(1);
    expect(summary.byGodown[0]).toMatchObject({ godownName: "Godown not selected", boxes: 4, assigned: false });
  });
});

describe("pickAdjacentWaitingSlip", () => {
  const queue = [
    { id: "s1", slipNo: "LS-1", createdAt: "2026-12-11T10:03:00Z" },
    { id: "s2", slipNo: "LS-2", createdAt: "2026-12-11T10:02:00Z" },
    { id: "s3", slipNo: "LS-3", createdAt: "2026-12-11T10:01:00Z" },
  ];

  it("moves from first to second when starting from the top", () => {
    const next = pickAdjacentWaitingSlip(queue, queue[0]!.createdAt, queue[0]!.id);
    expect(next?.id).toBe("s2");
    const third = pickAdjacentWaitingSlip(queue.slice(1), queue[1]!.createdAt, queue[1]!.id);
    expect(third?.id).toBe("s3");
    expect(pickAdjacentWaitingSlip([queue[2]!], queue[2]!.createdAt, queue[2]!.id)).toBeNull();
  });

  it("moves from last to second-last when starting from the bottom", () => {
    const secondLast = pickAdjacentWaitingSlip(queue, queue[2]!.createdAt, queue[2]!.id);
    expect(secondLast?.id).toBe("s2");
    const first = pickAdjacentWaitingSlip(queue.slice(0, 2), queue[1]!.createdAt, queue[1]!.id);
    expect(first?.id).toBe("s1");
    expect(pickAdjacentWaitingSlip([queue[0]!], queue[0]!.createdAt, queue[0]!.id)).toBeNull();
  });
});
