import { describe, expect, it } from "vitest";
import {
  ConversionError,
  convertEntry,
  convertMilli,
  describeEquivalents,
  exactStepMilli,
  formatQuantity,
} from "./conversion";
import type { UnitConfig } from "./units";

const productA: UnitConfig = {
  primary: "box",
  alternatives: ["piece", "sqft"],
  piecesPerBox: 4,
  sqftPerBox: "16",
  precision: { box: 2, piece: 0, sqft: 2 },
};
const productB: UnitConfig = { ...productA, piecesPerBox: 8, sqftPerBox: "12" };
const sixPerBox: UnitConfig = { ...productA, piecesPerBox: 6, sqftPerBox: "15.5" };
const piecePrimary: UnitConfig = { ...sixPerBox, primary: "piece", alternatives: ["box", "sqft"] };

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as ConversionError).code;
  }
  return "ok";
}

describe("convertMilli", () => {
  it("converts both ways exactly using each product's own box definition", () => {
    expect(convertMilli(1000, "box", "piece", productA)).toMatchObject({ milli: 4000, exact: true });
    expect(convertMilli(1000, "box", "sqft", productA)).toMatchObject({ milli: 16000, exact: true });
    expect(convertMilli(1000, "box", "piece", productB)).toMatchObject({ milli: 8000, exact: true });
    expect(convertMilli(1000, "box", "sqft", productB)).toMatchObject({ milli: 12000, exact: true });
    expect(convertMilli(3000, "piece", "box", productA)).toMatchObject({ milli: 750, exact: true });
    expect(convertMilli(100_000, "sqft", "box", productA)).toMatchObject({ milli: 6250, exact: true });
  });

  it("handles decimal sq ft per box", () => {
    expect(convertMilli(2000, "box", "sqft", sixPerBox)).toMatchObject({ milli: 31_000, exact: true });
    expect(convertMilli(31_000, "sqft", "piece", sixPerBox)).toMatchObject({ milli: 12_000, exact: true });
  });

  it("flags inexact results and gives a rounded value for display only", () => {
    const r = convertMilli(1000, "piece", "box", sixPerBox); // 1/6 box
    expect(r).toEqual({ milli: null, approxMilli: 167, exact: false });
  });

  it("round-trips without drift", () => {
    const toPieces = convertMilli(2500, "box", "piece", productA).milli!;
    expect(convertMilli(toPieces, "piece", "box", productA).milli).toBe(2500);
  });

  it("handles very large quantities without overflow", () => {
    expect(convertMilli(9_000_000_000, "box", "piece", productB).milli).toBe(72_000_000_000);
  });
});

describe("convertEntry", () => {
  it("converts valid entries to primary milli with a snapshot", () => {
    expect(convertEntry({ qty: "10", unit: "piece" }, productA, 3)).toEqual({
      entered: { qty: "10", unit: "piece" },
      primaryMilli: 2500,
      snapshot: { primary: "box", piecesPerBox: 4, sqftPerBox: "16", unitsVersion: 3 },
    });
    expect(convertEntry({ qty: "2.5", unit: "box" }, productA, 1).primaryMilli).toBe(2500);
    expect(convertEntry({ qty: "40", unit: "sqft" }, productA, 1).primaryMilli).toBe(2500);
  });

  it("the same entry gives different stock for products with different conversions", () => {
    expect(convertEntry({ qty: "8", unit: "piece" }, productA, 1).primaryMilli).toBe(2000);
    expect(convertEntry({ qty: "8", unit: "piece" }, productB, 1).primaryMilli).toBe(1000);
  });

  it("enforces the per-unit precision rules", () => {
    expect(code(() => convertEntry({ qty: "1.5", unit: "piece" }, productA, 1))).toBe("too-many-decimals");
    expect(code(() => convertEntry({ qty: "1.255", unit: "box" }, productA, 1))).toBe("too-many-decimals");
  });

  it("rejects units the product doesn't allow", () => {
    const boxOnly: UnitConfig = { ...productA, alternatives: [] };
    expect(code(() => convertEntry({ qty: "4", unit: "piece" }, boxOnly, 1))).toBe("unit-not-allowed");
  });

  it("rejects zero, negatives and garbage", () => {
    expect(code(() => convertEntry({ qty: "0", unit: "box" }, productA, 1))).toBe("not-positive");
    expect(code(() => convertEntry({ qty: "-1", unit: "box" }, productA, 1))).toBe("invalid-number");
    expect(code(() => convertEntry({ qty: "1e3", unit: "box" }, productA, 1))).toBe("invalid-number");
    expect(code(() => convertEntry({ qty: "", unit: "box" }, productA, 1))).toBe("invalid-number");
  });

  it("rejects conversions that can't be stored exactly, with nearest valid suggestions", () => {
    let message = "";
    try {
      convertEntry({ qty: "1", unit: "piece" }, sixPerBox, 1);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/^1 piece is ≈ 0.167 boxes/);
    expect(message).toMatch(/or use 3 pieces/); // 3 pieces = exactly 0.5 box

    try {
      convertEntry({ qty: "7", unit: "piece" }, sixPerBox, 1);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/or use 6 or 9 pieces/);
  });

  it("piece-primary products accept loose pieces exactly", () => {
    expect(convertEntry({ qty: "1", unit: "piece" }, piecePrimary, 1).primaryMilli).toBe(1000);
    expect(convertEntry({ qty: "2", unit: "box" }, piecePrimary, 1).primaryMilli).toBe(12_000);
  });
});

describe("display helpers", () => {
  it("formats quantities and equivalents", () => {
    expect(formatQuantity(1000, "box")).toBe("1 box");
    expect(formatQuantity(2500, "box")).toBe("2.5 boxes");
    expect(describeEquivalents(2500, productA)).toBe("2.5 boxes = 10 pieces = 40 sq ft");
    expect(describeEquivalents(1000, sixPerBox)).toBe("1 box = 6 pieces = 15.5 sq ft");
    expect(describeEquivalents(1000, piecePrimary)).toBe("1 piece = ≈ 0.167 boxes = ≈ 2.583 sq ft");
  });

  it("knows the smallest exact step per unit", () => {
    expect(exactStepMilli("piece", productA)).toBe(1000);
    expect(exactStepMilli("piece", sixPerBox)).toBe(3000); // 3 pieces = 0.5 box
    expect(exactStepMilli("sqft", productA)).toBe(80); // 0.08 sq ft = 0.005 box
  });
});
