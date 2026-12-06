import { describe, expect, it } from "vitest";
import {
  afterCursorFilter,
  EMPTY_PRODUCT_FILTERS,
  formatQty,
  likeContains,
  productFiltersFromParams,
  productFiltersToParams,
  searchTerm,
} from "./catalog";

const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";

describe("product filters in the URL", () => {
  it("round-trips valid filters", () => {
    const f = { ...EMPTY_PRODUCT_FILTERS, companyId: ID, q: "abc", sizeId: ID, unit: "box_piece" as const, lowOnly: true };
    expect(productFiltersFromParams(productFiltersToParams(f), false)).toEqual(f);
  });
  it("drops invalid ids and units", () => {
    const f = productFiltersFromParams(new URLSearchParams("company=1;drop&size=x&unit=sqft&low=yes"), false);
    expect(f).toEqual(EMPTY_PRODUCT_FILTERS);
  });
  it("only admins can ask for products no longer sold", () => {
    const p = new URLSearchParams("status=inactive");
    expect(productFiltersFromParams(p, false).status).toBe("active");
    expect(productFiltersFromParams(p, true).status).toBe("inactive");
  });
  it("leaves defaults out of the URL", () => {
    expect(productFiltersToParams(EMPTY_PRODUCT_FILTERS).toString()).toBe("");
  });
});

describe("search", () => {
  it("normalises like the database column", () => {
    expect(searchTerm("  AB   12 ")).toBe("ab 12");
  });
  it("escapes LIKE wildcards", () => {
    // input: 50%_x\   → every %, _ and \ gets a backslash in front
    expect(likeContains(String.raw`50%_x\ `.trim())).toBe(String.raw`%50\%\_x\\%`);
  });
});

describe("keyset cursor", () => {
  it("quotes the tile code so commas and brackets are safe", () => {
    expect(afterCursorFilter({ code: 'a,b("x")', id: ID })).toBe(
      `tile_code_norm.gt."a,b(\\"x\\")",and(tile_code_norm.eq."a,b(\\"x\\")",id.gt.${ID})`,
    );
  });
});

describe("formatQty", () => {
  it("uses Indian grouping and unit words", () => {
    expect(formatQty(123456.5, "sqft")).toBe("1,23,456.5 Sq. Ft.");
    expect(formatQty(1, "piece")).toBe("1 piece");
    expect(formatQty(12, "piece")).toBe("12 pieces");
  });
});
