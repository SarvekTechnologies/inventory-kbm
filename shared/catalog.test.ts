import { describe, expect, it } from "vitest";
import {
  afterCursorFilter,
  DATA_RETENTION_DAYS,
  EMPTY_PRODUCT_FILTERS,
  formatQty,
  groupLowStockAlerts,
  likeContains,
  productFiltersFromParams,
  productFiltersToParams,
  retentionCutoffIso,
  searchTerm,
  sizeFromSearch,
} from "./catalog";

const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
const ID2 = "9a8b7c6d-1d2a-4c5b-9e8f-0a1b2c3d4e5f";

describe("product filters in the URL", () => {
  it("round-trips valid filters", () => {
    const f = {
      ...EMPTY_PRODUCT_FILTERS,
      companyId: ID,
      godownId: ID2,
      q: "abc",
      sizeIds: [ID, ID2],
      unit: "box_piece" as const,
      lowOnly: true,
      maxBoxes: 40,
      minQty: 5,
      maxQty: 100,
      stockState: "in_stock" as const,
    };
    expect(productFiltersFromParams(productFiltersToParams(f), false)).toEqual(f);
  });
  it("drops invalid ids and units", () => {
    const f = productFiltersFromParams(new URLSearchParams("company=1;drop&godown=bad&size=x&unit=sqft&low=yes&maxBoxes=-5&stock=invalid"), false);
    expect(f).toEqual(EMPTY_PRODUCT_FILTERS);
  });
  it("reads several sizes, drops bad and repeated ones", () => {
    const f = productFiltersFromParams(new URLSearchParams(`size=${ID},x,${ID2.toUpperCase()},${ID}`), false);
    expect(f.sizeIds).toEqual([ID, ID2]);
    expect(productFiltersToParams(f).get("size")).toBe(`${ID},${ID2}`);
  });
  it("finds a size typed in the search box", () => {
    const sizes = [
      { id: "a", label: "2x2" },
      { id: "b", label: "12x18" },
    ];
    expect(sizeFromSearch("2 X 2", sizes)?.id).toBe("a");
    expect(sizeFromSearch("12*18", sizes)?.id).toBe("b");
    expect(sizeFromSearch("2x4", sizes)).toBeNull();
    expect(sizeFromSearch("AT2x2", sizes)).toBeNull();
    expect(sizeFromSearch("", sizes)).toBeNull();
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

describe("groupLowStockAlerts", () => {
  it("groups alerts hierarchically by natural size -> company -> tile code", () => {
    const grouped = groupLowStockAlerts([
      { productId: "3", tileCode: "B-2", sizeId: "s2", sizeLabel: "20x20", companyId: "c2", companyName: "Zeta", unit: "bag", piecesPerBox: null, totalQty: 2, lowStockThreshold: 5 },
      { productId: "1", tileCode: "A-10", sizeId: "s1", sizeLabel: "16x16", companyId: "c1", companyName: "Alpha", unit: "piece", piecesPerBox: 6, totalQty: 12, lowStockThreshold: 24 },
      { productId: "2", tileCode: "A-2", sizeId: "s1", sizeLabel: "16x16", companyId: "c1", companyName: "Alpha", unit: "piece", piecesPerBox: 6, totalQty: 6, lowStockThreshold: 24 },
      { productId: "4", tileCode: "M-1", sizeId: "s1", sizeLabel: "16x16", companyId: "c2", companyName: "Zeta", unit: "box", piecesPerBox: null, totalQty: 1, lowStockThreshold: 4 },
    ]);
    expect(grouped.map((g) => [g.sizeLabel, g.totalItems])).toEqual([
      ["16x16", 3],
      ["20x20", 1],
    ]);
    expect(grouped[0]!.companies.map((c) => c.companyName)).toEqual(["Alpha", "Zeta"]);
    expect(grouped[0]!.companies[0]!.items.map((i) => i.tileCode)).toEqual(["A-2", "A-10"]);
  });
});

describe("retentionCutoffIso", () => {
  it("keeps 5 days of audit and detail history", () => {
    expect(DATA_RETENTION_DAYS).toBe(5);
    const now = Date.parse("2026-12-11T10:00:00.000Z");
    expect(retentionCutoffIso(DATA_RETENTION_DAYS, now)).toBe("2026-12-06T10:00:00.000Z");
  });
});
