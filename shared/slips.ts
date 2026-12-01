import { z } from "zod";
import type { EnteredQuantity, UnitsSnapshot } from "./conversion";
import { UNITS, type Unit } from "./units";

/**
 * Loading slips.
 *
 *   draft ──submit──► submitted ──finalize (admin)──► finalized ──reverse (admin)──► finalized + reversed
 *     │                  ├──reject (admin, reason)──► rejected
 *     └──cancel──► cancelled ◄──cancel (owner)──┘
 *
 * Stock changes ONLY on finalize (and on reversal). Creating, saving,
 * submitting, cancelling or rejecting never touches stock, and nothing is
 * time-triggered.
 */

export const SLIP_STATUSES = ["draft", "submitted", "finalized", "rejected", "cancelled"] as const;
export type SlipStatus = (typeof SLIP_STATUSES)[number];

export const SLIP_STATUS_LABEL: Record<SlipStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  finalized: "Finalized",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const SLIP_STATUS_TONE: Record<SlipStatus, "neutral" | "info" | "success" | "danger" | "warning"> = {
  draft: "neutral",
  submitted: "info",
  finalized: "success",
  rejected: "danger",
  cancelled: "warning",
};

/** Keeps the finalize transaction far below Firestore's 500-write limit. */
export const MAX_SLIP_LINES = 50;

const id = z.string().regex(/^[A-Za-z0-9]{1,64}$/, "Select a value");

export const slipLineInput = z.object({
  productId: id,
  godownId: id,
  batchId: id.nullable(),
  qty: z.string().trim().min(1, "Enter a quantity").max(20),
  unit: z.enum(UNITS),
});
export type SlipLineInput = z.infer<typeof slipLineInput>;

export const slipFieldsInput = z.object({
  customerName: z.string().trim().max(80, "At most 80 characters"),
  vehicleNumber: z
    .string()
    .trim()
    .max(20, "At most 20 characters")
    .regex(/^[A-Za-z0-9 -]*$/, "Letters, numbers, spaces and - only")
    .transform((v) => v.toUpperCase()),
  remarks: z.string().trim().max(500, "At most 500 characters"),
});

export const slipSaveInput = slipFieldsInput.extend({
  lines: z.array(slipLineInput).max(MAX_SLIP_LINES, `At most ${MAX_SLIP_LINES} lines per slip`),
  /** Create/update and submit in one step. */
  submit: z.boolean().optional(),
});
export type SlipSaveInput = z.input<typeof slipSaveInput>;

export const rejectInput = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) });
export const reverseInput = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) });

/** A line as stored: what was entered, plus snapshots taken at save time. */
export interface SlipLine {
  productId: string;
  productName: string;
  tileCode: string;
  companyName: string;
  sizeLabel: string;
  godownId: string;
  godownName: string;
  batchId: string | null;
  batchCode: string | null;
  entered: EnteredQuantity;
  unitsSnapshot: UnitsSnapshot;
  /** Equivalent quantity in the product's primary unit (milli). */
  qtyMilli: number;
  primaryUnit: Unit;
}

export interface Slip {
  id: string;
  slipNumber: string;
  status: SlipStatus;
  staffId: string;
  staffName: string;
  customerName: string;
  vehicleNumber: string;
  remarks: string;
  lines: SlipLine[];
  godownIds: string[];
  dateKey: string;
  createdAt: number | null;
  updatedAt: number | null;
  submittedAt: number | null;
  finalizedAt: number | null;
  finalizedBy: string | null;
  finalizedByName: string | null;
  finalizedDateKey: string | null;
  rejectedAt: number | null;
  rejectedByName: string | null;
  rejectionReason: string | null;
  cancelledAt: number | null;
  reversedAt: number | null;
  reversedByName: string | null;
  reversalReason: string | null;
  correctedByName: string | null;
}

/** "LS-20261127-0007" */
export function formatSlipNumber(dateKey: string, n: number): string {
  return `LS-${dateKey.replace(/-/g, "")}-${String(n).padStart(4, "0")}`;
}

// ── Admin list query plan & indexes ─────────────────────────────────────

export interface SlipFilters {
  status: SlipStatus | "";
  dateKey: string;
  staffId: string;
  godownId: string;
  slipNumber: string;
}

export const EMPTY_SLIP_FILTERS: SlipFilters = { status: "", dateKey: "", staffId: "", godownId: "", slipNumber: "" };

export function slipEqualities(f: SlipFilters): Array<[string, string]> {
  const eq: Array<[string, string]> = [];
  if (f.status) eq.push(["status", f.status]);
  if (f.dateKey) eq.push(["dateKey", f.dateKey]);
  if (f.staffId) eq.push(["staffId", f.staffId]);
  return eq;
}

export function slipIndexSpecs() {
  const optional = ["status", "dateKey", "staffId"];
  const subsets = optional.reduce<string[][]>((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);
  const specs: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string; order?: "ASCENDING" | "DESCENDING"; arrayConfig?: "CONTAINS" }> }> = [];
  for (const eq of subsets) {
    for (const godown of [false, true]) {
      if (eq.length === 0 && !godown) continue; // single-field orderBy needs no composite
      specs.push({
        collectionGroup: "loadingSlips",
        fields: [
          ...eq.map((fieldPath) => ({ fieldPath, order: "ASCENDING" as const })),
          ...(godown ? [{ fieldPath: "godownIds", arrayConfig: "CONTAINS" as const }] : []),
          { fieldPath: "createdAt", order: "DESCENDING" as const },
        ],
      });
    }
  }
  return specs;
}
