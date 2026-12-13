import { describe, expect, it } from "vitest";
import {
  buildSizeReportSheets,
  expandProductsToSizeReportRows,
  formatExcelBoxCount,
  sanitizeSheetName,
} from "./size-report";

describe("formatExcelBoxCount", () => {
  it("returns whole numbers for exact boxes and clear text when loose pieces exist", () => {
    expect(formatExcelBoxCount(12, "box", null)).toBe(12);
    expect(formatExcelBoxCount(60, "piece", 6)).toBe(10);
    expect(formatExcelBoxCount(63, "piece", 6)).toBe("10 boxes + 3 pcs");
    expect(formatExcelBoxCount(8, "piece", 6)).toBe("1 box + 2 pcs");
    expect(formatExcelBoxCount(4, "piece", 6)).toBe("4 pcs");
    expect(formatExcelBoxCount(15, "piece", null)).toBe("15 pcs");
    expect(formatExcelBoxCount(5, "bag", null)).toBe("5 bags");
  });
});

describe("sanitizeSheetName", () => {
  it("strips invalid Excel characters and deduplicates names", () => {
    const used = new Set<string>();
    expect(sanitizeSheetName("2*4/special", used)).toBe("2-4-special");
    expect(sanitizeSheetName("2-4-special", used)).toBe("2-4-special (2)");
    expect(sanitizeSheetName("a".repeat(40), used)).toHaveLength(31);
  });
});

describe("buildSizeReportSheets", () => {
  it("builds one sheet per size sorted by godown then tile code with only Godown, Box, Tile Code", () => {
    const sheets = buildSizeReportSheets(
      [
        { godownName: "Godown 10", tileCode: "AT-10", sizeId: "s2", sizeLabel: "2x4", qty: 24, unit: "piece", piecesPerBox: 6 },
        { godownName: "Godown 2", tileCode: "AT-2", sizeId: "s2", sizeLabel: "2x4", qty: 14, unit: "piece", piecesPerBox: 6 },
        { godownName: "Godown 2", tileCode: "AT-1", sizeId: "s1", sizeLabel: "2x2", qty: 5, unit: "box", piecesPerBox: null },
      ],
      ["s2", "s1"],
    );

    expect(sheets.map((s) => s.name)).toEqual(["2x4", "2x2"]);
    expect(sheets[0]!.rows).toEqual([
      { godownName: "Godown 2", box: "2 boxes + 2 pcs", tileCode: "AT-2" },
      { godownName: "Godown 10", box: 4, tileCode: "AT-10" },
    ]);
    expect(sheets[1]!.rows).toEqual([{ godownName: "Godown 2", box: 5, tileCode: "AT-1" }]);
  });
});

describe("expandProductsToSizeReportRows", () => {
  const products = [
    { id: "p1", tileCode: "AT-1", sizeId: "s1", sizeLabel: "2x2", unit: "box" as const, piecesPerBox: null, godownQty: 12 },
    { id: "p2", tileCode: "AT-2", sizeId: "s1", sizeLabel: "2x2", unit: "box" as const, piecesPerBox: null, godownQty: 0 },
  ];

  it("uses filtered godownQty directly when godownId is specified", () => {
    const rows = expandProductsToSizeReportRows(products.slice(0, 1), [], {
      godownId: "g1",
      godownName: "Godown Alpha",
    });
    expect(rows).toEqual([
      { godownName: "Godown Alpha", tileCode: "AT-1", sizeId: "s1", sizeLabel: "2x2", qty: 12, unit: "box", piecesPerBox: null },
    ]);
  });

  it("subtracts displayQty per godown and applies zero-stock fallback only when enabled", () => {
    const stocks = [
      { productId: "p1", godownName: "Godown Alpha", qty: 15, displayQty: 3 },
      { productId: "p1", godownName: "Godown Beta", qty: 4, displayQty: 4 }, // 0 available
    ];

    const withFallback = expandProductsToSizeReportRows(products, stocks, { includeZeroFallback: true });
    expect(withFallback).toEqual([
      { godownName: "Godown Alpha", tileCode: "AT-1", sizeId: "s1", sizeLabel: "2x2", qty: 12, unit: "box", piecesPerBox: null },
      { godownName: "No godown stock", tileCode: "AT-2", sizeId: "s1", sizeLabel: "2x2", qty: 0, unit: "box", piecesPerBox: null },
    ]);

    const inStockOnly = expandProductsToSizeReportRows(products, stocks, { stockState: "in_stock", includeZeroFallback: true });
    expect(inStockOnly).toHaveLength(1);
    expect(inStockOnly[0]!.godownName).toBe("Godown Alpha");
  });
});
