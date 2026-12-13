import { splitBoxes } from "@/shared/boxes";
import type { StockUnit } from "@/shared/catalog";
import { compareNatural } from "@/shared/normalize";

export interface SizeReportRow {
  godownName: string;
  tileCode: string;
  sizeId: string;
  sizeLabel: string;
  qty: number;
  unit: StockUnit;
  piecesPerBox: number | null;
}

export interface SizeReportSheet {
  name: string;
  rows: { godownName: string; box: number | string; tileCode: string }[];
}

export interface ProductStockSnapshot {
  id: string;
  tileCode: string;
  sizeId: string;
  sizeLabel: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  godownQty?: number | null;
}

export interface RawGodownStockSnapshot {
  productId: string;
  godownName: string;
  qty: number;
  displayQty: number;
}

/**
 * Combines filtered products with per-godown available balances (`qty - displayQty`)
 * into normalized rows ready for `buildSizeReportSheets`, respecting stock state and
 * zero-stock fallback when quantity filters match empty tiles.
 */
export function expandProductsToSizeReportRows(
  products: readonly ProductStockSnapshot[],
  godownStocks: readonly RawGodownStockSnapshot[],
  options: {
    godownId?: string;
    godownName?: string;
    stockState?: "" | "in_stock" | "out_of_stock";
    includeZeroFallback?: boolean;
  } = {},
): SizeReportRow[] {
  if (products.length === 0) return [];

  if (options.godownId) {
    const gName = options.godownName || "Selected godown";
    return products.map((p) => ({
      godownName: gName,
      tileCode: p.tileCode,
      sizeId: p.sizeId,
      sizeLabel: p.sizeLabel,
      qty: Math.max(0, Number(p.godownQty ?? 0)),
      unit: p.unit,
      piecesPerBox: p.piecesPerBox,
    }));
  }

  const byProduct = new Map<string, { godownName: string; available: number }[]>();
  for (const s of godownStocks) {
    const available = Math.max(0, Number(s.qty) - Number(s.displayQty ?? 0));
    if (available <= 0) continue;
    const list = byProduct.get(s.productId);
    if (list) list.push({ godownName: s.godownName, available });
    else byProduct.set(s.productId, [{ godownName: s.godownName, available }]);
  }

  const out: SizeReportRow[] = [];
  for (const p of products) {
    if (options.stockState === "out_of_stock") {
      out.push({
        godownName: "No godown stock",
        tileCode: p.tileCode,
        sizeId: p.sizeId,
        sizeLabel: p.sizeLabel,
        qty: 0,
        unit: p.unit,
        piecesPerBox: p.piecesPerBox,
      });
      continue;
    }

    const stocked = byProduct.get(p.id) ?? [];
    if (stocked.length > 0) {
      for (const g of stocked) {
        out.push({
          godownName: g.godownName,
          tileCode: p.tileCode,
          sizeId: p.sizeId,
          sizeLabel: p.sizeLabel,
          qty: g.available,
          unit: p.unit,
          piecesPerBox: p.piecesPerBox,
        });
      }
    } else if (options.includeZeroFallback && options.stockState !== "in_stock") {
      out.push({
        godownName: "No godown stock",
        tileCode: p.tileCode,
        sizeId: p.sizeId,
        sizeLabel: p.sizeLabel,
        qty: 0,
        unit: p.unit,
        piecesPerBox: p.piecesPerBox,
      });
    }
  }
  return out;
}

/**
 * Formats godown stock as a simple Box value:
 *  - Whole boxes -> number (so Excel SUM() works directly)
 *  - Boxes + loose pieces -> "10 boxes + 2 pcs"
 *  - Piece-only / Bag-only -> "15 pcs" / "5 bags"
 */
export function formatExcelBoxCount(qty: number, unit: StockUnit, piecesPerBox: number | null): number | string {
  if (unit === "box") return qty;
  if (unit === "piece" && piecesPerBox) {
    const { boxes, loose } = splitBoxes(qty, piecesPerBox);
    if (loose === 0) return boxes;
    if (boxes === 0) return `${loose} pcs`;
    return `${boxes} ${boxes === 1 ? "box" : "boxes"} + ${loose} pcs`;
  }
  if (unit === "piece") return `${qty} pcs`;
  if (unit === "bag") return `${qty} ${qty === 1 ? "bag" : "bags"}`;
  return `${qty} sq ft`;
}

/** Sanitizes a size label into a valid, unique Excel worksheet name (<= 31 chars). */
export function sanitizeSheetName(label: string, used: Set<string>): string {
  const cleaned = label
    .replace(/[\\/?*[\]:]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31) || "Size";
  let candidate = cleaned;
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${i++})`;
    candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Groups rows into one worksheet per size (in natural/picked order),
 * sorted inside each sheet by Godown Name then Tile Code.
 */
export function buildSizeReportSheets(
  rows: readonly SizeReportRow[],
  orderedSizeIds: readonly string[] = [],
): SizeReportSheet[] {
  const bySize = new Map<string, { sizeLabel: string; items: SizeReportRow[] }>();
  for (const r of rows) {
    const entry = bySize.get(r.sizeId);
    if (entry) entry.items.push(r);
    else bySize.set(r.sizeId, { sizeLabel: r.sizeLabel, items: [r] });
  }

  const keys = [...bySize.keys()].sort((a, b) => {
    const ia = orderedSizeIds.indexOf(a);
    const ib = orderedSizeIds.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return compareNatural(bySize.get(a)!.sizeLabel, bySize.get(b)!.sizeLabel);
  });

  const usedNames = new Set<string>();
  return keys.map((sizeId) => {
    const group = bySize.get(sizeId)!;
    const sorted = [...group.items].sort(
      (a, b) => compareNatural(a.godownName, b.godownName) || compareNatural(a.tileCode, b.tileCode),
    );
    return {
      name: sanitizeSheetName(group.sizeLabel || "Size", usedNames),
      rows: sorted.map((r) => ({
        godownName: r.godownName,
        box: formatExcelBoxCount(r.qty, r.unit, r.piecesPerBox),
        tileCode: r.tileCode,
      })),
    };
  });
}
