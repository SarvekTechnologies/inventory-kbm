import { normalizeText } from "./inventory-upload";
import { compareNatural, normalizeSize } from "./normalize";
import { formatNumber, formatQty, UNIT_LABEL, type StockUnit, type UnitSetup } from "./units";

/** Unit filter: the product's setup (Piece only, Box + Piece, Box only, Bag only). */
export type UnitFilter = "" | Exclude<UnitSetup, "sqft">;
const UNIT_FILTERS = ["piece", "box_piece", "box", "bag"];

/**
 * Company-first inventory: shared types, filter parsing and the keyset
 * cursor used for "Load more". Client-safe, no I/O.
 */

export const PRODUCTS_PAGE_SIZE = 10;

/** Most sizes that can be picked at once. */
export const MAX_SIZE_FILTERS = 12;

/** Days of audit logs and historical details kept and displayed. */
export const DATA_RETENTION_DAYS = 5;

export function retentionCutoffIso(days = DATA_RETENTION_DAYS, nowMs = Date.now()): string {
  return new Date(nowMs - days * 86_400_000).toISOString();
}

export interface ProductFilters {
  /** Empty = search across all companies. */
  companyId: string;
  q: string;
  /**
   * Sizes to show (empty = every size). Size is its own field, not part of
   * the tile-code search. With several sizes, results come one size at a
   * time in this order, so sizes never mix.
   */
  sizeIds: string[];
  /** Empty = all godowns. When set, shows & filters stock in that godown only. */
  godownId: string;
  unit: UnitFilter;
  lowOnly: boolean;
  /** Optional upper limit in boxes (Box-only & Box+Piece products). */
  maxBoxes: number | null;
  /** Optional minimum available quantity (in stock unit). */
  minQty: number | null;
  /** Optional maximum available quantity (in stock unit). */
  maxQty: number | null;
  /** Quick availability filter. */
  stockState: "" | "in_stock" | "out_of_stock";
  /** Admins can browse products that are no longer sold. */
  status: "active" | "inactive";
}

export const EMPTY_PRODUCT_FILTERS: ProductFilters = {
  companyId: "",
  q: "",
  sizeIds: [],
  godownId: "",
  unit: "",
  lowOnly: false,
  maxBoxes: null,
  minQty: null,
  maxQty: null,
  stockState: "",
  status: "active",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function parseNonNegNumber(raw: string | null): number | null {
  if (!raw || !raw.trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Filters from the URL; anything invalid is dropped. */
export function productFiltersFromParams(params: URLSearchParams, allowInactive: boolean): ProductFilters {
  const company = params.get("company") ?? "";
  const godown = params.get("godown") ?? "";
  const sizes = (params.get("size") ?? "").split(",").filter(isUuid);
  const unit = params.get("unit");
  const stock = params.get("stock");
  return {
    companyId: isUuid(company) ? company : "",
    q: (params.get("q") ?? "").slice(0, 60),
    sizeIds: [...new Set(sizes.map((s) => s.toLowerCase()))].slice(0, MAX_SIZE_FILTERS),
    godownId: isUuid(godown) ? godown : "",
    unit: UNIT_FILTERS.includes(unit ?? "") ? (unit as UnitFilter) : "",
    lowOnly: params.get("low") === "1",
    maxBoxes: parseNonNegNumber(params.get("maxBoxes")),
    minQty: parseNonNegNumber(params.get("minQty")),
    maxQty: parseNonNegNumber(params.get("maxQty")),
    stockState: stock === "in_stock" || stock === "out_of_stock" ? stock : "",
    status: allowInactive && params.get("status") === "inactive" ? "inactive" : "active",
  };
}

export function productFiltersToParams(f: ProductFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.companyId) p.set("company", f.companyId);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.sizeIds.length) p.set("size", f.sizeIds.join(","));
  if (f.godownId) p.set("godown", f.godownId);
  if (f.unit) p.set("unit", f.unit);
  if (f.lowOnly) p.set("low", "1");
  if (f.maxBoxes !== null) p.set("maxBoxes", String(f.maxBoxes));
  if (f.minQty !== null) p.set("minQty", String(f.minQty));
  if (f.maxQty !== null) p.set("maxQty", String(f.maxQty));
  if (f.stockState) p.set("stock", f.stockState);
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

/**
 * Keyset cursor: the last row's sort values (tile_code_norm, id). With
 * several sizes picked, `size` is the size that row belongs to; paging
 * goes on inside that size, then moves to the next one.
 */
export interface ProductCursor {
  code: string;
  id: string;
  size?: string;
}

/**
 * The size a typed search means, if the text is just a size such as
 * "2x2", "2 X 2" or "12*18" that matches one of the known sizes.
 */
export function sizeFromSearch<T extends { id: string; label: string }>(q: string, sizes: readonly T[]): T | null {
  const typed = normalizeSize(q);
  if (!/^\d+(\.\d+)?x\d+(\.\d+)?$/.test(typed)) return null;
  return sizes.find((s) => normalizeSize(s.label) === typed) ?? null;
}

/** Quotes a value for a PostgREST `or=(...)` filter. */
function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** PostgREST filter for "rows after this cursor" in (tile_code_norm, id) order. */
export function afterCursorFilter(c: ProductCursor): string {
  return `tile_code_norm.gt.${quote(c.code)},and(tile_code_norm.eq.${quote(c.code)},id.gt.${c.id})`;
}

// ── Hierarchical low-stock alerts ────────────────────────────────────────

export interface LowStockAlertItem {
  productId: string;
  tileCode: string;
  sizeId: string;
  sizeLabel: string;
  companyId: string;
  companyName: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  totalQty: number;
  lowStockThreshold: number;
}

export interface LowStockCompanyGroup {
  companyId: string;
  companyName: string;
  items: LowStockAlertItem[];
}

export interface LowStockSizeGroup {
  sizeId: string;
  sizeLabel: string;
  totalItems: number;
  companies: LowStockCompanyGroup[];
}

/** Groups low-stock alerts hierarchically: Size (natural order) -> Company -> Product. */
export function groupLowStockAlerts(rows: readonly LowStockAlertItem[]): LowStockSizeGroup[] {
  const bySize = new Map<string, { sizeId: string; sizeLabel: string; byCompany: Map<string, LowStockCompanyGroup> }>();
  for (const row of rows) {
    let sizeGroup = bySize.get(row.sizeId);
    if (!sizeGroup) {
      sizeGroup = { sizeId: row.sizeId, sizeLabel: row.sizeLabel, byCompany: new Map() };
      bySize.set(row.sizeId, sizeGroup);
    }
    let companyGroup = sizeGroup.byCompany.get(row.companyId);
    if (!companyGroup) {
      companyGroup = { companyId: row.companyId, companyName: row.companyName, items: [] };
      sizeGroup.byCompany.set(row.companyId, companyGroup);
    }
    companyGroup.items.push(row);
  }
  return [...bySize.values()]
    .sort((a, b) => compareNatural(a.sizeLabel, b.sizeLabel))
    .map((sg) => {
      const companies = [...sg.byCompany.values()]
        .sort((a, b) => compareNatural(a.companyName, b.companyName))
        .map((cg) => ({
          ...cg,
          items: [...cg.items].sort((a, b) => compareNatural(a.tileCode, b.tileCode)),
        }));
      return {
        sizeId: sg.sizeId,
        sizeLabel: sg.sizeLabel,
        totalItems: companies.reduce((sum, c) => sum + c.items.length, 0),
        companies,
      };
    });
}

// ── Display ──────────────────────────────────────────────────────────────

export { formatNumber, formatQty, UNIT_LABEL };
export type { StockUnit };
