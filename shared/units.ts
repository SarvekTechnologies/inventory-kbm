import { z } from "zod";

/**
 * Inventory units and quantity representation.
 *
 * Quantities are stored as integer **milli-units** of a product's primary
 * unit (1 box = 1000) so arithmetic is exact. Entered quantities are kept as
 * decimal strings, never floats. Conversion maths arrives in Phase 6; this
 * module holds the shared vocabulary and decimal ↔ milli helpers.
 */

export const UNITS = ["box", "piece", "sqft"] as const;
export type Unit = (typeof UNITS)[number];

export const UNIT_LABEL: Record<Unit, { one: string; many: string; short: string }> = {
  box: { one: "box", many: "boxes", short: "box" },
  piece: { one: "piece", many: "pieces", short: "pc" },
  sqft: { one: "sq ft", many: "sq ft", short: "sq ft" },
};

export const MILLI = 1000;
export const MAX_DECIMALS = 3;

/** Plain non-negative decimal with up to `decimals` places: "12", "0.5", "15.75". */
export function decimalPattern(decimals = MAX_DECIMALS): RegExp {
  return decimals === 0 ? /^\d{1,9}$/ : new RegExp(`^\\d{1,9}(\\.\\d{1,${decimals}})?$`);
}

/** "12.5" → 12500. Throws on anything that is not an exact ≤3-dp decimal. */
export function decimalToMilli(value: string): number {
  const v = value.trim();
  if (!decimalPattern().test(v)) throw new Error(`Invalid quantity "${value}"`);
  const [whole, frac = ""] = v.split(".");
  return Number(whole) * MILLI + Number(frac.padEnd(MAX_DECIMALS, "0"));
}

/** 12500 → "12.5"; 12000 → "12"; -250 → "-0.25". */
export function milliToDecimal(milli: number): string {
  if (!Number.isSafeInteger(milli)) throw new Error(`Invalid milli quantity ${milli}`);
  const sign = milli < 0 ? "-" : "";
  const abs = Math.abs(milli);
  const whole = Math.floor(abs / MILLI);
  const frac = String(abs % MILLI).padStart(MAX_DECIMALS, "0").replace(/0+$/, "");
  return `${sign}${whole}${frac ? `.${frac}` : ""}`;
}

/** Zod: decimal string with at most `decimals` places, optionally > 0. */
export function decimalString({
  decimals = MAX_DECIMALS,
  positive = false,
  max,
}: { decimals?: number; positive?: boolean; max?: number } = {}) {
  return z
    .string()
    .trim()
    .regex(
      decimalPattern(decimals),
      decimals === 0 ? "Enter a whole number" : `Enter a number with up to ${decimals} decimal places`,
    )
    // Zod 4 still runs refinements after a failed regex, so guard before converting.
    .refine((v) => !positive || !decimalPattern(decimals).test(v) || decimalToMilli(v) > 0, "Must be greater than 0")
    .refine((v) => max === undefined || !decimalPattern(decimals).test(v) || decimalToMilli(v) <= max * MILLI, `At most ${max}`);
}

/**
 * Per-product unit configuration. Tiles are packed in boxes, so every
 * conversion is derived exactly from two numbers:
 *   piecesPerBox — whole pieces in one box
 *   sqftPerBox   — area one box covers (decimal string, ≤ 3 dp)
 * `primary` is the unit stock balances are kept in; `alternatives` are the
 * other units staff may enter quantities in.
 */
export const unitConfigSchema = z
  .object({
    primary: z.enum(UNITS),
    alternatives: z.array(z.enum(UNITS)).max(2),
    piecesPerBox: z
      .number({ error: "Enter a number" })
      .int("Whole pieces only")
      .min(1, "At least 1")
      .max(10_000, "At most 10,000"),
    sqftPerBox: decimalString({ positive: true, max: 100_000 }),
    /** Decimal places allowed when entering a quantity in each unit. */
    precision: z.object({
      box: z.number().int().min(0).max(MAX_DECIMALS),
      piece: z.number().int().min(0).max(MAX_DECIMALS),
      sqft: z.number().int().min(0).max(MAX_DECIMALS),
    }),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.alternatives.includes(cfg.primary)) {
      ctx.addIssue({ code: "custom", path: ["alternatives"], message: "The primary unit can't also be an alternative" });
    }
    if (new Set(cfg.alternatives).size !== cfg.alternatives.length) {
      ctx.addIssue({ code: "custom", path: ["alternatives"], message: "Duplicate alternative unit" });
    }
  });

export type UnitConfig = z.infer<typeof unitConfigSchema>;

export const DEFAULT_UNIT_CONFIG: UnitConfig = {
  primary: "box",
  alternatives: ["piece", "sqft"],
  piecesPerBox: 4,
  sqftPerBox: "16",
  precision: { box: 0, piece: 0, sqft: 2 },
};

/** Human summary, e.g. "1 box = 4 pieces = 16 sq ft". */
export function describeUnitConfig(cfg: Pick<UnitConfig, "piecesPerBox" | "sqftPerBox">): string {
  const pieces = `${cfg.piecesPerBox} ${cfg.piecesPerBox === 1 ? "piece" : "pieces"}`;
  return `1 box = ${pieces} = ${cfg.sqftPerBox} sq ft`;
}
