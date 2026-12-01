import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  inventoryIndexSpecs,
  inventoryPlan,
  matchesExtraWords,
  planIndexKey,
  specIndexKey,
  type InventoryFilters,
} from "./inventory";

describe("filters ↔ URL", () => {
  it("round-trips and drops defaults", () => {
    const f: InventoryFilters = { ...EMPTY_FILTERS, q: "atom", companyId: "abc123", godownId: "g1" };
    const params = filtersToParams(f);
    expect(params.toString()).toBe("q=atom&companyId=abc123&godownId=g1");
    expect(filtersFromParams(params, true)).toEqual(f);
  });

  it("drops invalid ids and only lets admins request inactive items", () => {
    const p = new URLSearchParams("companyId=../x&status=inactive");
    expect(filtersFromParams(p, false)).toMatchObject({ companyId: "", status: "active" });
    expect(filtersFromParams(p, true).status).toBe("inactive");
  });
});

describe("inventoryPlan", () => {
  it("queries products without godown/batch filters", () => {
    const plan = inventoryPlan({ ...EMPTY_FILTERS, q: "AT-45 glossy", companyId: "c1", sizeId: "s1" });
    expect(plan).toEqual({
      collection: "products",
      equals: [
        ["status", "active"],
        ["companyId", "c1"],
        ["sizeId", "s1"],
      ],
      arrayContains: ["searchTokens", "at-45"],
      orderBy: "tileCodeNorm",
      extraWords: ["glossy"],
    });
  });

  it("queries in-stock balances when a godown or batch is selected", () => {
    const plan = inventoryPlan({ ...EMPTY_FILTERS, godownId: "g1", batch: " B-1 " });
    expect(plan.collection).toBe("stockBalances");
    expect(plan.equals).toEqual([
      ["productStatus", "active"],
      ["inStock", true],
      ["godownId", "g1"],
      ["batchCodeNorm", "b-1"],
    ]);
  });

  it("every possible filter combination has a composite index", () => {
    const specKeys = new Set(inventoryIndexSpecs().map(specIndexKey));
    const ids = ["", "x1"];
    let checked = 0;
    for (const companyId of ids)
      for (const categoryId of ids)
        for (const sizeId of ids)
          for (const godownId of ids)
            for (const batch of ["", "b1"])
              for (const q of ["", "atom"])
                for (const status of ["active", "inactive"] as const) {
                  const plan = inventoryPlan({ q, companyId, categoryId, sizeId, godownId, batch, status });
                  expect(specKeys.has(planIndexKey(plan)), planIndexKey(plan)).toBe(true);
                  checked++;
                }
    expect(checked).toBe(128); // 2^7 combinations
  });

  it("the committed firestore.indexes.json contains every generated index", () => {
    const committed = JSON.parse(readFileSync("backend/firebase/firestore.indexes.json", "utf8")) as {
      indexes: Array<{ collectionGroup: string; fields: unknown }>;
    };
    const keys = new Set(
      committed.indexes.map((i) => specIndexKey(i as Parameters<typeof specIndexKey>[0])),
    );
    for (const spec of inventoryIndexSpecs()) expect(keys.has(specIndexKey(spec))).toBe(true);
  });
});

describe("matchesExtraWords", () => {
  it("requires every extra word as a token", () => {
    expect(matchesExtraWords(["atom", "glossy", "glo"], ["glo"])).toBe(true);
    expect(matchesExtraWords(["atom"], ["glossy"])).toBe(false);
    expect(matchesExtraWords(undefined, [])).toBe(true);
  });
});
