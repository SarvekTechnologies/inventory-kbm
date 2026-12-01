import { z } from "zod";
import { MOVEMENT_TYPES, type MovementType } from "./stock";
import { UNITS } from "./units";

/** Godown transfers, stock adjustments, ledger and audit queries. */

const id = z.string().regex(/^[A-Za-z0-9]{1,64}$/, "Select a value");

export const transferInput = z
  .object({
    productId: id,
    fromGodownId: id,
    toGodownId: id,
    batchId: id.nullable(),
    qty: z.string().trim().min(1, "Enter a quantity").max(20),
    unit: z.enum(UNITS),
    remarks: z.string().trim().max(300),
  })
  .refine((v) => v.fromGodownId !== v.toGodownId, { path: ["toGodownId"], message: "Choose a different godown" });
export type TransferInput = z.input<typeof transferInput>;

export const adjustmentInput = z.object({
  productId: id,
  godownId: id,
  batchId: id.nullable(),
  direction: z.enum(["increase", "decrease"]),
  qty: z.string().trim().min(1, "Enter a quantity").max(20),
  unit: z.enum(UNITS),
  reason: z.string().trim().min(3, "Give a reason").max(300),
});
export type AdjustmentInput = z.input<typeof adjustmentInput>;

// ── Ledger (stockMovements) query plan & indexes ────────────────────────

export interface LedgerFilters {
  from: string; // YYYY-MM-DD
  to: string;
  productId: string;
  godownId: string;
  performedBy: string;
  type: MovementType | "";
}

export const EMPTY_LEDGER_FILTERS: LedgerFilters = { from: "", to: "", productId: "", godownId: "", performedBy: "", type: "" };

export function ledgerEqualities(f: LedgerFilters): Array<[string, string]> {
  const eq: Array<[string, string]> = [];
  if (f.productId) eq.push(["productId", f.productId]);
  if (f.godownId) eq.push(["godownId", f.godownId]);
  if (f.performedBy) eq.push(["performedBy", f.performedBy]);
  if (f.type && (MOVEMENT_TYPES as readonly string[]).includes(f.type)) eq.push(["type", f.type]);
  return eq;
}

type Field = { fieldPath: string; order?: "ASCENDING" | "DESCENDING"; arrayConfig?: "CONTAINS" };

/** Equality subsets × ordering by (dateKey desc, createdAt desc); date range reuses the same index. */
export function ledgerIndexSpecs(): Array<{ collectionGroup: string; fields: Field[] }> {
  const optional = ["productId", "godownId", "performedBy", "type"];
  const subsets = optional.reduce<string[][]>((acc, x) => acc.concat(acc.map((s) => [...s, x])), [[]]);
  return subsets.map((eq) => ({
    collectionGroup: "stockMovements",
    fields: [
      ...eq.map((fieldPath) => ({ fieldPath, order: "ASCENDING" as const })),
      { fieldPath: "dateKey", order: "DESCENDING" as const },
      { fieldPath: "createdAt", order: "DESCENDING" as const },
    ],
  }));
}

/** Audit log viewer: filter by target type and/or actor, newest first. */
export function auditIndexSpecs(): Array<{ collectionGroup: string; fields: Field[] }> {
  return [["targetType"], ["actorId"], ["targetType", "actorId"]].map((eq) => ({
    collectionGroup: "auditLogs",
    fields: [...eq.map((fieldPath) => ({ fieldPath, order: "ASCENDING" as const })), { fieldPath: "at", order: "DESCENDING" as const }],
  }));
}
