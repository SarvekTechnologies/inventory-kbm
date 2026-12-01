import { z } from "zod";
import type { RecordStatus } from "./master-data";
import { decimalString, unitConfigSchema, type Unit, type UnitConfig } from "./units";

/** Product schemas and types shared by the admin UI and the API. */

const id = z.string().regex(/^[A-Za-z0-9]{1,64}$/, "Select a value");

export const productInput = z.object({
  name: z.string().trim().min(1, "Required").max(120, "At most 120 characters"),
  tileCode: z
    .string()
    .trim()
    .min(1, "Required")
    .max(40, "At most 40 characters")
    .regex(/^[A-Za-z0-9 ._/#-]+$/, "Letters, numbers, spaces and . _ / # - only"),
  companyId: id,
  categoryId: id,
  sizeId: id,
  description: z.string().trim().max(1000, "At most 1000 characters"),
  units: unitConfigSchema,
  /** Low-stock threshold in the primary unit; "0" = no warning. */
  minStock: decimalString(),
});

export type ProductInput = z.input<typeof productInput>;

export const productUpdateSchema = productInput
  .partial()
  .extend({ status: z.enum(["active", "inactive"]).optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

// ── Images ───────────────────────────────────────────────────────────────

export const MAX_PRODUCT_IMAGES = 10;
export const IMAGE_ID = /^[A-Za-z0-9-]{8,64}$/;

export function productImagePaths(productId: string, imageId: string) {
  return {
    path: `products/${productId}/${imageId}.webp`,
    thumbPath: `products/${productId}/${imageId}_thumb.webp`,
  };
}

export const registerImageSchema = z.object({
  imageId: z.string().regex(IMAGE_ID),
  width: z.number().int().min(1).max(10_000),
  height: z.number().int().min(1).max(10_000),
});

export interface ProductImage {
  id: string;
  path: string;
  url: string;
  thumbPath: string;
  thumbUrl: string;
  width: number;
  height: number;
  isPrimary: boolean;
  uploadedAt: number;
}

// ── Records as read by the client ────────────────────────────────────────

export interface Product {
  id: string;
  name: string;
  tileCode: string;
  companyId: string;
  companyName: string;
  categoryId: string;
  categoryName: string;
  sizeId: string;
  sizeLabel: string;
  description: string;
  units: UnitConfig;
  unitsVersion: number;
  minStock: string;
  minStockMilli: number;
  images: ProductImage[];
  primaryImageUrl: string | null;
  primaryThumbUrl: string | null;
  totalStockMilli: number;
  /** Stock per godown in primary milli-units (maintained by the stock engine). */
  stockByGodown?: Record<string, number>;
  lowStock: boolean;
  status: RecordStatus;
  createdAt: number | null;
  updatedAt: number | null;
}

export function enabledUnits(units: Pick<UnitConfig, "primary" | "alternatives">): Unit[] {
  return [units.primary, ...units.alternatives];
}
