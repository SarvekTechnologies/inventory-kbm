import { describe, expect, it } from "vitest";
import { attachmentKind, checkSlipLines, isShortageList, normalizeVehicle, type SlipLineDraft } from "./slips";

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
    [{ unit: "sqft" as const, stockUnit: "sqft" as const, qtyText: "1.2345" }, "At most 3 decimal places."],
    [{ unit: "piece" as const, stockUnit: "sqft" as const }, "This tile is counted in Sq. Ft. only."],
  ])("explains a bad line %#", (patch, message) => {
    const l = line(patch);
    expect(checkSlipLines([l]).errors.get(l.key)).toBe(message);
  });
  it("allows pieces for a Sq. Ft. tile with a conversion", () => {
    expect(checkSlipLines([line({ stockUnit: "sqft", sqftPerPiece: 4, unit: "piece" })]).errors.size).toBe(0);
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
