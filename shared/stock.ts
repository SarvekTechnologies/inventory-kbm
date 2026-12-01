import { z } from "zod";
import type { EnteredQuantity, UnitsSnapshot } from "./conversion";
import type { RecordStatus } from "./master-data";
import { UNITS, type Unit } from "./units";

/**
 * Stock model shared by UI and API.
 *
 * Stock is tracked per Product + Godown + Batch in
 * stockBalances/{productId}__{godownId}__{batchKey}. Stock without a batch
 * uses the fixed batch key "_UNBATCHED". Different batches are never merged.
 */

export const UNBATCHED = "_UNBATCHED";

export function batchKeyOf(batchId: string | null): string {
  return batchId ?? UNBATCHED;
}

export function balanceId(productId: string, godownId: string, batchId: string | null): string {
  return `${productId}__${godownId}__${batchKeyOf(batchId)}`;
}

/** Business day used for movement `dateKey` (reports, daily totals). */
export const BUSINESS_TIME_ZONE = "Asia/Kolkata";

export function businessDateKey(date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE }).format(date);
}

export const MOVEMENT_TYPES = [
  "OPENING",
  "PURCHASE",
  "SLIP_DEDUCTION",
  "ADJUSTMENT",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "REVERSAL",
  "CORRECTION",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const MOVEMENT_LABEL: Record<MovementType, string> = {
  OPENING: "Opening stock",
  PURCHASE: "Stock added",
  SLIP_DEDUCTION: "Loading slip",
  ADJUSTMENT: "Adjustment",
  TRANSFER_OUT: "Transfer out",
  TRANSFER_IN: "Transfer in",
  REVERSAL: "Reversal",
  CORRECTION: "Correction",
};

const id = z.string().regex(/^[A-Za-z0-9]{1,64}$/, "Select a value");

// ── Batches ──────────────────────────────────────────────────────────────

export const batchInput = z.object({
  batchCode: z
    .string()
    .trim()
    .min(1, "Required")
    .max(40, "At most 40 characters")
    .regex(/^[A-Za-z0-9 ._/#-]+$/, "Letters, numbers, spaces and . _ / # - only"),
  shade: z.string().trim().max(40, "At most 40 characters"),
  notes: z.string().trim().max(300, "At most 300 characters"),
});
export type BatchInput = z.input<typeof batchInput>;

export const batchUpdateSchema = batchInput
  .partial()
  .extend({ status: z.enum(["active", "inactive"]).optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export interface Batch {
  id: string;
  productId: string;
  batchCode: string;
  shade: string;
  notes: string;
  status: RecordStatus;
  createdAt: number | null;
}

// ── Stock receipts (opening stock / stock added) ─────────────────────────

export const RECEIPT_TYPES = ["OPENING", "PURCHASE"] as const;

export const stockReceiptInput = z.object({
  productId: id,
  godownId: id,
  batchId: id.nullable(),
  type: z.enum(RECEIPT_TYPES),
  qty: z.string().trim().min(1, "Enter a quantity").max(20),
  unit: z.enum(UNITS),
  remarks: z.string().trim().max(300, "At most 300 characters"),
});
export type StockReceiptInput = z.input<typeof stockReceiptInput>;

// ── Records as read by the client ────────────────────────────────────────

export interface StockBalance {
  id: string;
  productId: string;
  godownId: string;
  godownName: string;
  batchId: string | null;
  batchKey: string;
  batchCode: string | null;
  qtyMilli: number;
  primaryUnit: Unit;
  updatedAt: number | null;
}

export interface StockMovement {
  id: string;
  productId: string;
  godownId: string;
  batchId: string | null;
  type: MovementType;
  qtyMilli: number;
  entered: EnteredQuantity;
  unitsSnapshot: UnitsSnapshot;
  balanceBeforeMilli: number;
  balanceAfterMilli: number;
  refType: string;
  refId: string;
  performedBy: string;
  performedByName: string;
  dateKey: string;
  remarks: string;
  createdAt: number | null;
}

/** Details returned with a 409 when stock is insufficient (used by slips too). */
export interface StockShortage {
  productId: string;
  productName: string;
  godownId: string;
  godownName: string;
  batchId: string | null;
  batchCode: string | null;
  availableMilli: number;
  requiredMilli: number;
  primaryUnit: Unit;
}
