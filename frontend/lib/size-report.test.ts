import { describe, expect, it } from "vitest";
import { buildSizeReportSheets, formatExcelBoxCount, sanitizeSheetName } from "./size-report";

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
