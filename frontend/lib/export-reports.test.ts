import { describe, expect, it } from "vitest";
import { buildCsvContent, sanitizeCsvCell, type ExportColumn } from "./export-reports";

describe("sanitizeCsvCell", () => {
  it("quotes fields containing commas, quotes, or newlines", () => {
    expect(sanitizeCsvCell("Atom, Tiles")).toBe('"Atom, Tiles"');
    expect(sanitizeCsvCell('Quote "2x2"')).toBe('"Quote ""2x2"""');
    expect(sanitizeCsvCell("Line1\nLine2")).toBe('"Line1\nLine2"');
  });

  it("neutralizes spreadsheet formula prefixes on strings while preserving numbers", () => {
    expect(sanitizeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell("+cmd")).toBe("'+cmd");
    expect(sanitizeCsvCell("-1+1")).toBe("'-1+1");
    expect(sanitizeCsvCell("@SUM")).toBe("'@SUM");
    expect(sanitizeCsvCell(-42)).toBe("-42");
    expect(sanitizeCsvCell(0)).toBe("0");
    expect(sanitizeCsvCell(null)).toBe("");
  });
});

describe("buildCsvContent", () => {
  it("adds UTF-8 BOM and formats headers + rows cleanly", () => {
    interface Row {
      godown: string;
      boxes: number;
      code: string;
    }
    const cols: ExportColumn<Row>[] = [
      { header: "Godown Name", key: "godown", value: (r) => r.godown },
      { header: "Total Boxes", key: "boxes", value: (r) => r.boxes },
      { header: "Tile Code", key: "code", value: (r) => r.code },
    ];
    const csv = buildCsvContent(cols, [
      { godown: "Main, Warehouse", boxes: 40, code: "AT-101" },
      { godown: "Godown B", boxes: 12, code: "BX-202" },
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines).toEqual([
      "Godown Name,Total Boxes,Tile Code",
      '"Main, Warehouse",40,AT-101',
      "Godown B,12,BX-202",
    ]);
  });
});
