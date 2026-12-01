import { describe, expect, it } from "vitest";
import { formatSizeLabel, normalizeSize, normalizeText } from "@/shared/normalize";

describe("normalizeText", () => {
  it("trims, lower-cases and collapses whitespace", () => {
    expect(normalizeText("  Atom   Ceramics ")).toBe("atom ceramics");
    expect(normalizeText("FLOOR\tTiles")).toBe("floor tiles");
  });

  it("treats full-width and composed characters consistently", () => {
    expect(normalizeText("ＡＴＯＭ")).toBe("atom");
  });
});

describe("size labels", () => {
  it.each([
    ["2x2", "2×2", "2x2"],
    ["2 X 4", "2×4", "2x4"],
    ["12 * 18", "12×18", "12x18"],
    [" 12×18 ", "12×18", "12x18"],
    ["600 x 600 mm", "600×600 mm", "600x600mm"],
  ])("%s → display %s, match %s", (input, display, norm) => {
    expect(formatSizeLabel(input)).toBe(display);
    expect(normalizeSize(input)).toBe(norm);
  });

  it("treats spacing and separator variants as the same size", () => {
    expect(normalizeSize("12 x 18")).toBe(normalizeSize("12X18"));
  });
});
