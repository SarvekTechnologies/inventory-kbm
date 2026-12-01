import { normalizeText } from "./normalize";

/**
 * Inventory search: filters, URL persistence and the Firestore query plan.
 *
 * Firestore allows ONE array-contains per query and no substring search, so:
 *  - free text → prefix tokens (`searchTokens array-contains <first word>`);
 *    further words are matched client-side on the returned page;
 *  - no godown/batch filter → query `products` (one row per product);
 *  - godown and/or batch filter → query `stockBalances` (one row per
 *    product × godown × batch, only rows with stock), which carry the same
 *    product fields and tokens.
 * Sorting is always by tile code. Every combination has a composite index
 * generated from this file (backend/scripts/generate-indexes.mts) and a
 * unit test asserts none is missing.
 */

export const INVENTORY_PAGE_SIZE = 20;

export interface InventoryFilters {
  q: string;
  companyId: string;
  categoryId: string;
  sizeId: string;
  godownId: string;
  /** Batch code (exact, case-insensitive). */
  batch: string;
  status: "active" | "inactive";
}

export const EMPTY_FILTERS: InventoryFilters = {
  q: "",
  companyId: "",
  categoryId: "",
  sizeId: "",
  godownId: "",
  batch: "",
  status: "active",
};

const KEYS = ["q", "companyId", "categoryId", "sizeId", "godownId", "batch", "status"] as const;
const ID = /^[A-Za-z0-9]{1,64}$/;

/** Parse filters from a URL query string; anything invalid is dropped. */
export function filtersFromParams(params: URLSearchParams, allowInactive: boolean): InventoryFilters {
  const f: InventoryFilters = { ...EMPTY_FILTERS };
  f.q = (params.get("q") ?? "").slice(0, 60);
  for (const k of ["companyId", "categoryId", "sizeId", "godownId"] as const) {
    const v = params.get(k) ?? "";
    f[k] = ID.test(v) ? v : "";
  }
  f.batch = (params.get("batch") ?? "").slice(0, 40);
  f.status = allowInactive && params.get("status") === "inactive" ? "inactive" : "active";
  return f;
}

export function filtersToParams(f: InventoryFilters): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of KEYS) {
    const v = f[k];
    if (v && !(k === "status" && v === "active")) p.set(k, v);
  }
  return p;
}

export function hasActiveFilters(f: InventoryFilters): boolean {
  return filtersToParams(f).toString() !== "";
}

/** Normalised search words; the first (up to 20 chars) is the indexed token. */
export function searchWords(q: string): string[] {
  return normalizeText(q)
    .split(" ")
    .map((w) => w.slice(0, 20))
    .filter(Boolean);
}

// ── Query plan ───────────────────────────────────────────────────────────

export type InventorySource = "products" | "stockBalances";

export interface QueryPlan {
  collection: InventorySource;
  equals: Array<[field: string, value: string | boolean]>;
  arrayContains: [field: "searchTokens", value: string] | null;
  orderBy: "tileCodeNorm";
  /** Remaining words to match client-side against each row's tokens. */
  extraWords: string[];
}

export function inventoryPlan(f: InventoryFilters): QueryPlan {
  const useBalances = Boolean(f.godownId || f.batch.trim());
  const equals: QueryPlan["equals"] = useBalances
    ? [
        ["productStatus", f.status],
        ["inStock", true],
      ]
    : [["status", f.status]];
  if (f.godownId) equals.push(["godownId", f.godownId]);
  if (useBalances && f.batch.trim()) equals.push(["batchCodeNorm", normalizeText(f.batch)]);
  if (f.companyId) equals.push(["companyId", f.companyId]);
  if (f.categoryId) equals.push(["categoryId", f.categoryId]);
  if (f.sizeId) equals.push(["sizeId", f.sizeId]);

  const words = searchWords(f.q);
  return {
    collection: useBalances ? "stockBalances" : "products",
    equals,
    arrayContains: words[0] ? ["searchTokens", words[0]] : null,
    orderBy: "tileCodeNorm",
    extraWords: words.slice(1),
  };
}

/** Client-side check for the extra search words (prefix match on tokens). */
export function matchesExtraWords(tokens: readonly string[] | undefined, words: string[]): boolean {
  if (words.length === 0) return true;
  const set = new Set(tokens ?? []);
  return words.every((w) => set.has(w));
}

// ── Index definitions (consumed by the generator and tests) ─────────────

export interface IndexSpec {
  collectionGroup: InventorySource;
  fields: Array<{ fieldPath: string; order?: "ASCENDING"; arrayConfig?: "CONTAINS" }>;
}

/** Every composite index the inventory queries can need. */
export function inventoryIndexSpecs(): IndexSpec[] {
  const specs: IndexSpec[] = [];
  const optional = ["companyId", "categoryId", "sizeId"];
  const subsets = (arr: string[]): string[][] =>
    arr.reduce<string[][]>((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);

  const variants: Array<{ collection: InventorySource; base: string[] }> = [
    { collection: "products", base: ["status"] },
    { collection: "stockBalances", base: ["productStatus", "inStock", "godownId"] },
    { collection: "stockBalances", base: ["productStatus", "inStock", "batchCodeNorm"] },
    { collection: "stockBalances", base: ["productStatus", "inStock", "godownId", "batchCodeNorm"] },
  ];
  for (const v of variants) {
    for (const extra of subsets(optional)) {
      for (const withSearch of [false, true]) {
        specs.push({
          collectionGroup: v.collection,
          fields: [
            ...[...v.base, ...extra].map((fieldPath) => ({ fieldPath, order: "ASCENDING" as const })),
            ...(withSearch ? [{ fieldPath: "searchTokens", arrayConfig: "CONTAINS" as const }] : []),
            { fieldPath: "tileCodeNorm", order: "ASCENDING" as const },
          ],
        });
      }
    }
  }
  return specs;
}

/** Index key for comparing a plan with the defined indexes (equality order-insensitive). */
export function planIndexKey(plan: Pick<QueryPlan, "collection" | "equals" | "arrayContains">): string {
  const eq = plan.equals.map(([f]) => f).sort().join(",");
  return `${plan.collection}|${eq}|${plan.arrayContains ? "searchTokens" : ""}|tileCodeNorm`;
}

export function specIndexKey(spec: IndexSpec): string {
  const eq = spec.fields
    .filter((f) => f.order && f.fieldPath !== "tileCodeNorm")
    .map((f) => f.fieldPath)
    .sort()
    .join(",");
  const arr = spec.fields.some((f) => f.arrayConfig) ? "searchTokens" : "";
  return `${spec.collectionGroup}|${eq}|${arr}|tileCodeNorm`;
}
