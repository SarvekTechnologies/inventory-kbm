import { describe, expect, it } from "vitest";
import { buildSearchTokens } from "./search-tokens";

describe("buildSearchTokens", () => {
  const tokens = buildSearchTokens({ tileCode: "AT-4521", name: "Marble Glossy", companyName: "Atom", sizeLabel: "2×2" });

  it("indexes tile-code prefixes with and without punctuation and per segment", () => {
    for (const t of ["a", "at", "at-4", "at-4521", "at45", "at4521", "4521", "45"]) expect(tokens).toContain(t);
  });

  it("indexes word prefixes of name and company, case-insensitively", () => {
    for (const t of ["mar", "marble", "glo", "glossy", "ato", "atom"]) expect(tokens).toContain(t);
  });

  it("indexes the size", () => {
    expect(tokens).toContain("2x2");
  });

  it("does not index infixes", () => {
    expect(tokens).not.toContain("rble");
    expect(tokens).not.toContain("521");
  });

  it("is de-duplicated and bounded", () => {
    expect(new Set(tokens).size).toBe(tokens.length);
    const long = buildSearchTokens({ tileCode: "X".repeat(40), name: "y".repeat(120), companyName: "", sizeLabel: "" });
    expect(long.length).toBeLessThanOrEqual(60);
  });
});
