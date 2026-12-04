import type { StockUnit } from "./inventory-upload";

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

export const SLIP_STATUSES = ["draft", "submitted", "finalized", "rejected", "cancelled", "reversed"] as const;
export type SlipStatus = (typeof SLIP_STATUSES)[number];

export const SLIP_STATUS_LABEL: Record<SlipStatus, string> = {
  draft: "Draft",
  submitted: "Waiting for admin",
  finalized: "Finalized",
  rejected: "Rejected",
  cancelled: "Cancelled",
  reversed: "Undone",
};

export const SLIP_STATUS_TONE: Record<SlipStatus, "neutral" | "info" | "success" | "danger" | "warning"> = {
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

function decimals(n: number): number {
  const s = String(n);
  return s.includes(".") ? s.split(".")[1]!.length : 0;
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
    else if (l.unit === "piece" && !Number.isInteger(qty)) error = "Pieces must be a whole number.";
    else if (l.unit === "sqft" && decimals(qty) > 3) error = "At most 3 decimal places.";
    else if (l.unit !== l.stockUnit && !(l.stockUnit === "sqft" && l.sqftPerPiece)) {
      error = `This tile is counted in ${l.stockUnit === "sqft" ? "Sq. Ft." : "pieces"} only.`;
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

export function attachmentKind(mime: string): "image" | "pdf" | null {
  if (mime === "application/pdf") return "pdf";
  if ((ATTACHMENT_TYPES as readonly string[]).includes(mime)) return "image";
  return null;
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
