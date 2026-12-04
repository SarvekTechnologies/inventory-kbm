import { z } from "zod";

/**
 * Master data: companies, categories, sizes, godowns.
 * Shared by the admin forms (client) and the API (server). Client-safe.
 */

export const MASTER_TYPES = [
  "companies",
  "categories",
  "sizes",
  "godowns",
] as const;
export type MasterType = (typeof MASTER_TYPES)[number];

export function isMasterType(value: unknown): value is MasterType {
  return (
    typeof value === "string" &&
    (MASTER_TYPES as readonly string[]).includes(value)
  );
}

export const STATUSES = ["active", "inactive"] as const;
export type RecordStatus = (typeof STATUSES)[number];

// ── Input schemas ────────────────────────────────────────────────────────

const name = z
  .string()
  .trim()
  .min(1, "Required")
  .max(80, "At most 80 characters");

export const companyInput = z.object({ name });
export const categoryInput = z.object({ name });

export const sizeInput = z.object({
  label: z
    .string()
    .trim()
    .min(1, "Required")
    .max(30, "At most 30 characters")
    .regex(/^[0-9A-Za-z×*.\s-]+$/, "Use numbers and x, e.g. 2x2 or 12x18"),
  // Not stored in Supabase (sizes sort naturally); kept optional for older code.
  sortOrder: z
    .number({ error: "Enter a number" })
    .int("Whole numbers only")
    .min(0, "0 or more")
    .max(9999, "At most 9999")
    .optional(),
});

export const godownInput = z.object({
  name,
  // `code` and `description` are not stored in Supabase; kept optional for older code.
  code: z
    .string()
    .trim()
    .max(12, "At most 12 characters")
    .regex(/^[A-Za-z0-9-]*$/, "Letters, numbers and - only")
    .transform((v) => v.toUpperCase())
    .optional(),
  address: z.string().trim().max(300, "At most 300 characters").optional(),
  description: z.string().trim().max(500, "At most 500 characters").optional(),
});

export const MASTER_INPUT = {
  companies: companyInput,
  categories: categoryInput,
  sizes: sizeInput,
  godowns: godownInput,
} as const;

export type MasterInput<T extends MasterType> = z.output<
  (typeof MASTER_INPUT)[T]
>;

/** PATCH body: any subset of fields and/or a status change. */
export function masterUpdateSchema<T extends MasterType>(type: T) {
  return (MASTER_INPUT[type] as z.ZodObject)
    .partial()
    .extend({ status: z.enum(STATUSES).optional() })
    .strict()
    .refine((v) => Object.keys(v).length > 0, "Nothing to update");
}

// ── Records as read by the client ────────────────────────────────────────

interface BaseRecord {
  id: string;
  status: RecordStatus;
  createdAt: number | null;
  updatedAt: number | null;
}

export interface Company extends BaseRecord {
  name: string;
}
export interface Category extends BaseRecord {
  name: string;
}
export interface Size extends BaseRecord {
  label: string;
  sortOrder: number;
}
export interface Godown extends BaseRecord {
  name: string;
  code: string;
  address: string;
  description: string;
}

export interface MasterRecordMap {
  companies: Company;
  categories: Category;
  sizes: Size;
  godowns: Godown;
}

export type MasterRecord<T extends MasterType = MasterType> =
  MasterRecordMap[T];
