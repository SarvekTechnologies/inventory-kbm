import { splitBoxes, totalPieces } from "./boxes";
import { compareNatural } from "./normalize";
import { quantityLabel, setupWords, unitSetup, type StockUnit } from "./units";

/**
 * Loading slips.
 *
 *   draft ──submit──► submitted ──finalize (admin)──► finalized ──undo (admin)──► reversed
 *     │                  ├──reject (admin, reason)──► rejected
 *     └──cancel──► cancelled ◄──cancel──┘
 *
 * Stock changes only when an admin finalizes (and when an admin undoes a
 * finalized slip). The database functions enforce every transition.
 */

export const SLIP_STATUSES = ["uploading", "draft", "submitted", "finalized", "rejected", "cancelled", "reversed"] as const;
export type SlipStatus = (typeof SLIP_STATUSES)[number];

export const SLIP_STATUS_LABEL: Record<SlipStatus, string> = {
  uploading: "Uploading",
  draft: "Draft",
  submitted: "Waiting for admin",
  finalized: "Finalized",
  rejected: "Rejected",
  cancelled: "Cancelled",
  reversed: "Undone",
};

export const SLIP_STATUS_TONE: Record<SlipStatus, "neutral" | "info" | "success" | "danger" | "warning"> = {
  uploading: "info",
  draft: "neutral",
  submitted: "info",
  finalized: "success",
  rejected: "danger",
  cancelled: "warning",
  reversed: "warning",
};

export const MAX_SLIP_LINES = 50;
/** Staff see their own slips from the last two days (enforced by RLS). */
export const STAFF_SLIP_DAYS = 2;
export const SLIP_PAGE_SIZE = 20;

export const ATTACHMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Large PDFs and raw camera images up to 50 MB (images are compressed before upload). */
export const MAX_SLIP_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_SLIP_IMAGE_RAW_BYTES = 50 * 1024 * 1024;
export const MAX_SLIP_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024;
/** Photos/pages per uploaded slip (the database allows 1 + 9). */
export const MAX_SLIP_FILES = 10;
/** Photos per damage report. */
export const MAX_DAMAGE_PHOTOS = 6;

/** One line being edited in a slip form. */
export interface SlipLineDraft {
  key: string;
  productId: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  stockUnit: StockUnit;
  sqftPerPiece: number | null;
  /** This tile's own box size; when set (and counted in pieces) the line takes boxes + loose pieces. */
  piecesPerBox?: number | null;
  godownId: string;
  /** Whole boxes (boxed tiles only). */
  boxesText?: string;
  /** Loose pieces for boxed tiles; otherwise the whole quantity. */
  qtyText: string;
  unit: StockUnit;
}

/** Lines of boxed tiles counted in pieces are entered as boxes + loose pieces. */
export const usesBoxes = (l: Pick<SlipLineDraft, "unit" | "stockUnit" | "piecesPerBox">) =>
  l.unit === "piece" && l.stockUnit === "piece" && Boolean(l.piecesPerBox);

export interface SlipLinePayload {
  product_id: string;
  godown_id: string;
  qty: number;
  unit: StockUnit;
}

/**
 * Checks slip lines before sending them. Returns a message per line key
 * (empty map = all good) plus the payload for the database.
 */
export function checkSlipLines(lines: SlipLineDraft[]): { errors: Map<string, string>; payload: SlipLinePayload[] } {
  const errors = new Map<string, string>();
  const payload: SlipLinePayload[] = [];
  const seen = new Set<string>();
  if (lines.length > MAX_SLIP_LINES) errors.set("_form", `A slip can have at most ${MAX_SLIP_LINES} lines.`);
  for (const l of lines) {
    const num = (t: string) => (/^\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN);
    const text = l.qtyText.trim().replace(/,/g, "");
    const boxed = usesBoxes(l);
    const boxText = boxed ? (l.boxesText ?? "").trim().replace(/,/g, "") : "";
    const boxes = boxText ? num(boxText) : 0;
    const loose = text ? num(text) : boxed ? 0 : Number.NaN;
    // Total pieces = boxes x this tile's pieces per box + loose pieces.
    const qty = boxed ? boxes * (l.piecesPerBox ?? 0) + loose : loose;
    let error: string | null = null;
    if (!l.godownId) error = "Choose the godown.";
    else if (!text && !boxText) error = boxed ? "Enter boxes, loose pieces, or both." : "Enter the quantity.";
    else if (boxed && !Number.isInteger(boxes)) error = "Boxes must be a whole number.";
    else if (Number.isNaN(qty)) error = "Enter a number, e.g. 25.";
    else if (qty <= 0) error = "Must be more than 0.";
    else if (l.unit !== "sqft" && !Number.isInteger(qty)) error = `${quantityLabel(l.unit)} must be a whole number.`;
    else if (toStockUnit(qty, l.unit, l.stockUnit, l.piecesPerBox ?? null) === null) {
      error = `This item is counted in ${setupWords(unitSetup({ unit: l.stockUnit, piecesPerBox: l.piecesPerBox ?? null }))} only.`;
    } else if (seen.has(`${l.productId}|${l.godownId}|${l.unit}`)) error = "This tile and godown is already on the slip.";
    if (error) errors.set(l.key, error);
    else {
      seen.add(`${l.productId}|${l.godownId}|${l.unit}`);
      payload.push({ product_id: l.productId, godown_id: l.godownId, qty, unit: l.unit });
    }
  }
  return { errors, payload };
}

/** Vehicle numbers are stored in capitals without extra spaces. */
export function normalizeVehicle(v: string): string {
  return v.trim().replace(/\s+/g, " ").toUpperCase().slice(0, 20);
}

export function attachmentKind(mime: string, fileName?: string): "image" | "pdf" | null {
  const m = mime.trim().toLowerCase();
  if (m === "application/pdf") return "pdf";
  if (m === "image/jpg" || (ATTACHMENT_TYPES as readonly string[]).includes(m)) return "image";
  if (!m && fileName) {
    const ext = fileName.trim().toLowerCase().split(".").pop();
    if (ext === "pdf") return "pdf";
    if (ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp") return "image";
  }
  return null;
}

export function normalizeAttachmentMime(mime: string, fileName?: string): string {
  const m = mime.trim().toLowerCase();
  if (m === "image/jpg") return "image/jpeg";
  if (m) return m;
  const ext = (fileName ?? "").trim().toLowerCase().split(".").pop();
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

export interface Shortage {
  product_id: string;
  godown_id: string;
  tile_code: string;
  godown: string;
  unit: StockUnit;
  available: number;
  /** Pieces kept on display in that godown (not available for slips). */
  on_display?: number;
  needed: number;
}

export function isShortageList(v: unknown): v is Shortage[] {
  return Array.isArray(v) && v.every((x) => x && typeof x === "object" && "tile_code" in x && "needed" in x);
}

/** One slip line as the finalize preview needs it. */
export interface DeductionLine {
  productId: string;
  tileCode: string;
  godownId: string;
  godownName: string;
  qty: number;
  unit: StockUnit;
  stockUnit: StockUnit;
  sqftPerPiece: number | null;
  piecesPerBox: number | null;
}

/** What finalizing takes out of one tile in one godown (lines for the same pair are added up). */
export interface DeductionRow {
  productId: string;
  tileCode: string;
  godownId: string;
  godownName: string;
  unit: StockUnit;
  piecesPerBox: number | null;
  /** In the tile's stock unit; null when the line's unit can't be converted. */
  take: number | null;
  /** Free to load now: godown stock minus pieces marked for display there. */
  available: number;
  after: number | null;
  short: boolean;
}

/**
 * Line quantity in the product's stock unit, as the database's to_stock_unit()
 * does: same unit as is; boxes → pieces only for Box + Piece; anything else
 * (including Sq. Ft.) can't be used — null.
 */
export function toStockUnit(qty: number, unit: StockUnit, stockUnit: StockUnit, piecesPerBox: number | null): number | null {
  if (unit === stockUnit && unit !== "sqft") return qty;
  if (unit === "box" && stockUnit === "piece" && piecesPerBox) return qty * piecesPerBox;
  return null;
}

/**
 * Preview of the stock a finalize would take out, mirroring finalize_slip():
 * lines are grouped per tile + godown, and only stock not kept on display
 * counts as available. The database re-checks everything when finalizing.
 */
export function deductionSummary(
  lines: DeductionLine[],
  stock: { productId: string; godownId: string; qty: number; displayQty: number }[],
): DeductionRow[] {
  const rows = new Map<string, DeductionRow>();
  for (const l of lines) {
    const key = `${l.productId}|${l.godownId}`;
    const take = toStockUnit(l.qty, l.unit, l.stockUnit, l.piecesPerBox);
    const row = rows.get(key);
    if (row) {
      row.take = row.take === null || take === null ? null : Math.round((row.take + take) * 1000) / 1000;
      continue;
    }
    const s = stock.find((x) => x.productId === l.productId && x.godownId === l.godownId);
    rows.set(key, {
      productId: l.productId,
      tileCode: l.tileCode,
      godownId: l.godownId,
      godownName: l.godownName,
      unit: l.stockUnit,
      piecesPerBox: l.piecesPerBox,
      take,
      available: s ? Math.round((s.qty - s.displayQty) * 1000) / 1000 : 0,
      after: null,
      short: false,
    });
  }
  for (const r of rows.values()) {
    r.after = r.take === null ? null : Math.round((r.available - r.take) * 1000) / 1000;
    r.short = r.after !== null && r.after < 0;
  }
  return [...rows.values()];
}

export interface GodownOption {
  id: string;
  name: string;
  status: string;
}

export interface ProductGodownBalance {
  godownId: string;
  qty: number;
  displayQty: number;
}

export interface AvailableGodownOption {
  id: string;
  name: string;
  freeQty: number;
  /** True when this option is kept only because an existing slip line already picked it, despite 0 free stock. */
  unavailable?: boolean;
}

/**
 * Filters godowns for a slip line to only those with free stock (`qty - displayQty > 0`).
 * Preserves an already-selected godown on existing lines (marked `unavailable: true`)
 * so opening an older draft never silently clears its selection.
 */
export function selectAvailableGodowns(
  godowns: readonly GodownOption[],
  stockForProduct: readonly ProductGodownBalance[],
  selectedGodownId?: string,
): { options: AvailableGodownOption[]; autoSelectId: string | null; availableCount: number } {
  const freeByGodown = new Map<string, number>();
  for (const row of stockForProduct) {
    const free = Math.max(0, Math.round((row.qty - row.displayQty) * 1000) / 1000);
    freeByGodown.set(row.godownId, free);
  }
  const available: AvailableGodownOption[] = [];
  for (const g of godowns) {
    if (g.status !== "active") continue;
    const free = freeByGodown.get(g.id) ?? 0;
    if (free > 0) available.push({ id: g.id, name: g.name, freeQty: free });
  }
  const options = [...available];
  if (selectedGodownId && !available.some((g) => g.id === selectedGodownId)) {
    const existing = godowns.find((g) => g.id === selectedGodownId);
    if (existing) {
      options.unshift({ id: existing.id, name: existing.name, freeQty: freeByGodown.get(existing.id) ?? 0, unavailable: true });
    }
  }
  return {
    options,
    autoSelectId: available.length === 1 ? available[0]!.id : null,
    availableCount: available.length,
  };
}

export interface SlipSummaryItem {
  godownId: string;
  godownName: string;
  stockUnit: StockUnit;
  unit: StockUnit;
  piecesPerBox: number | null;
  qty: number;
}

export interface SlipGodownSummary {
  godownId: string;
  godownName: string;
  boxes: number;
  loosePieces: number;
  singlePieces: number;
  bags: number;
  assigned: boolean;
}

export interface SlipBoxSummary {
  totalBoxes: number;
  totalLoosePieces: number;
  totalSinglePieces: number;
  totalBags: number;
  byGodown: SlipGodownSummary[];
}

function parseWholeInput(text: string | undefined): number {
  const clean = (text ?? "").trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(clean)) return 0;
  const n = Number(clean);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Converts an active SlipEditor draft row into a normalized summary item for real-time box totals. */
export function draftToSummaryItem(line: SlipLineDraft, resolvedGodownId: string, godownName: string): SlipSummaryItem {
  if (usesBoxes(line)) {
    const boxes = parseWholeInput(line.boxesText);
    const loose = parseWholeInput(line.qtyText);
    return {
      godownId: resolvedGodownId,
      godownName,
      stockUnit: line.stockUnit,
      unit: "piece",
      piecesPerBox: line.piecesPerBox ?? null,
      qty: totalPieces(boxes, loose, line.piecesPerBox ?? null),
    };
  }
  return {
    godownId: resolvedGodownId,
    godownName,
    stockUnit: line.stockUnit,
    unit: line.unit,
    piecesPerBox: line.piecesPerBox ?? null,
    qty: parseWholeInput(line.qtyText),
  };
}

export interface WaitingSlipRef {
  id: string;
  slipNo: string;
  createdAt: string;
}

/**
 * Given a waiting queue ordered newest-first (createdAt desc, id desc) and the
 * slip just finalized, chooses the next slip to review:
 *  - Moves to the next slip after it (so starting from first moves to second).
 *  - If it was the last slip, moves to the previous one (so starting from last moves to second-last).
 */
export function pickAdjacentWaitingSlip(
  waitingSlips: readonly WaitingSlipRef[],
  currentCreatedAt: string,
  currentId: string,
): WaitingSlipRef | null {
  const remaining = waitingSlips.filter((s) => s.id !== currentId);
  if (remaining.length === 0) return null;
  const next = remaining.find(
    (s) => s.createdAt < currentCreatedAt || (s.createdAt === currentCreatedAt && s.id < currentId),
  );
  if (next) return next;
  // Current was at/past the end of the queue: take the closest one before it (second-last).
  for (let i = remaining.length - 1; i >= 0; i--) {
    const prev = remaining[i]!;
    if (prev.createdAt > currentCreatedAt || (prev.createdAt === currentCreatedAt && prev.id > currentId)) {
      return prev;
    }
  }
  return remaining[remaining.length - 1] ?? null;
}

/**
 * Dynamically calculates total boxes (using each product's pieces-per-box conversion)
 * and a godown-wise breakdown, keeping loose pieces, Piece-only, and Bag totals clear.
 */
export function summarizeSlipQuantities(items: readonly SlipSummaryItem[]): SlipBoxSummary {
  const map = new Map<string, SlipGodownSummary>();
  let totalBoxes = 0;
  let totalLoosePieces = 0;
  let totalSinglePieces = 0;
  let totalBags = 0;

  for (const item of items) {
    const qty = Math.max(0, item.qty);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    let boxes = 0;
    let loosePieces = 0;
    let singlePieces = 0;
    let bags = 0;

    if (item.unit === "box") {
      boxes = qty;
    } else if (item.unit === "piece" && item.piecesPerBox) {
      const split = splitBoxes(qty, item.piecesPerBox);
      boxes = split.boxes;
      loosePieces = split.loose;
    } else if (item.unit === "bag" || item.stockUnit === "bag") {
      bags = qty;
    } else if (item.unit === "piece") {
      singlePieces = qty;
    }

    if (boxes === 0 && loosePieces === 0 && singlePieces === 0 && bags === 0) continue;

    totalBoxes += boxes;
    totalLoosePieces += loosePieces;
    totalSinglePieces += singlePieces;
    totalBags += bags;

    const assigned = Boolean(item.godownId);
    const key = assigned ? item.godownId : "__unassigned__";
    const existing = map.get(key);
    if (existing) {
      existing.boxes += boxes;
      existing.loosePieces += loosePieces;
      existing.singlePieces += singlePieces;
      existing.bags += bags;
    } else {
      map.set(key, {
        godownId: key,
        godownName: assigned ? item.godownName || "Selected godown" : "Godown not selected",
        boxes,
        loosePieces,
        singlePieces,
        bags,
        assigned,
      });
    }
  }

  const byGodown = [...map.values()].sort((a, b) => {
    if (a.assigned !== b.assigned) return a.assigned ? -1 : 1;
    return compareNatural(a.godownName, b.godownName);
  });

  return { totalBoxes, totalLoosePieces, totalSinglePieces, totalBags, byGodown };
}
