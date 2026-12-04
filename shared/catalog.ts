import { normalizeText, UNIT_LABEL, type StockUnit } from "./inventory-upload";

/**
 * Company-first inventory: shared types, filter parsing and the keyset
 * cursor used for "Load more". Client-safe, no I/O.
 */

export const PRODUCTS_PAGE_SIZE = 10;

export interface ProductFilters {
  /** Empty = search across all companies. */
  companyId: string;
  q: string;
  sizeId: string;
  unit: "" | StockUnit;
  lowOnly: boolean;
  /** Admins can browse products that are no longer sold. */
  status: "active" | "inactive";
}

export const EMPTY_PRODUCT_FILTERS: ProductFilters = {
  companyId: "",
  q: "",
  sizeId: "",
  unit: "",
  lowOnly: false,
  status: "active",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Filters from the URL; anything invalid is dropped. */
export function productFiltersFromParams(params: URLSearchParams, allowInactive: boolean): ProductFilters {
  const company = params.get("company") ?? "";
  const size = params.get("size") ?? "";
  const unit = params.get("unit");
  return {
    companyId: isUuid(company) ? company : "",
    q: (params.get("q") ?? "").slice(0, 60),
    sizeId: isUuid(size) ? size : "",
    unit: unit === "piece" || unit === "sqft" ? unit : "",
    lowOnly: params.get("low") === "1",
    status: allowInactive && params.get("status") === "inactive" ? "inactive" : "active",
  };
}

export function productFiltersToParams(f: ProductFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.companyId) p.set("company", f.companyId);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.sizeId) p.set("size", f.sizeId);
  if (f.unit) p.set("unit", f.unit);
  if (f.lowOnly) p.set("low", "1");
  if (f.status === "inactive") p.set("status", "inactive");
  return p;
}

/** Text typed in the search box, normalised like `products.tile_code_norm`. */
export function searchTerm(q: string): string {
  return normalizeText(q).slice(0, 40);
}

/** Escapes LIKE wildcards so a typed `%` or `_` matches literally. */
export function likeContains(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Keyset cursor: the last row's sort values (tile_code_norm, id). */
export interface ProductCursor {
  code: string;
  id: string;
}

/** Quotes a value for a PostgREST `or=(...)` filter. */
function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** PostgREST filter for "rows after this cursor" in (tile_code_norm, id) order. */
export function afterCursorFilter(c: ProductCursor): string {
  return `tile_code_norm.gt.${quote(c.code)},and(tile_code_norm.eq.${quote(c.code)},id.gt.${c.id})`;
}

// ── Display ──────────────────────────────────────────────────────────────

/** 1234.5 → "1,234.5" (Indian grouping), at most 3 decimals. */
export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);
}

export function formatQty(n: number, unit: StockUnit): string {
  if (unit === "piece") return `${formatNumber(n)} ${n === 1 ? "piece" : "pieces"}`;
  return `${formatNumber(n)} ${UNIT_LABEL.sqft}`;
}

export { UNIT_LABEL };
export type { StockUnit };
