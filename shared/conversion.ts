import { decimalPattern, decimalToMilli, MILLI, milliToDecimal, UNIT_LABEL, type Unit, type UnitConfig } from "./units";

/**
 * Exact unit-conversion engine.
 *
 * Every product defines one box exactly: `piecesPerBox` (integer) and
 * `sqftPerBox` (decimal, ≤ 3 dp). Any quantity in any unit is therefore an
 * exact rational number of boxes, and converting between units is a
 * rational multiplication done in BigInt — no floating point at all.
 *
 * Stock is stored in integer milli-units of the primary unit. A conversion
 * is accepted only if the result is an exact whole number of milli-units;
 * otherwise it is rejected (never silently rounded), and the caller gets
 * the nearest valid alternatives to show the user.
 */

export interface UnitsSnapshot {
  primary: Unit;
  piecesPerBox: number;
  sqftPerBox: string;
  unitsVersion: number;
}

export function snapshotOf(units: UnitConfig, unitsVersion: number): UnitsSnapshot {
  return {
    primary: units.primary,
    piecesPerBox: units.piecesPerBox,
    sqftPerBox: units.sqftPerBox,
    unitsVersion,
  };
}

interface Fraction {
  num: bigint;
  den: bigint;
}

/** milli-units of `unit` per 1 box, as a fraction (all exact). */
function milliPerBox(unit: Unit, s: Pick<UnitsSnapshot, "piecesPerBox" | "sqftPerBox">): Fraction {
  switch (unit) {
    case "box":
      return { num: 1000n, den: 1n };
    case "piece":
      return { num: BigInt(s.piecesPerBox) * 1000n, den: 1n };
    case "sqft":
      return { num: BigInt(decimalToMilli(s.sqftPerBox)), den: 1n };
  }
}

/**
 * Convert `milli` of unit `from` into milli of unit `to`, as an exact
 * fraction: milli_to = milli_from × perBox(to) / perBox(from).
 */
function convertFraction(milli: bigint, from: Unit, to: Unit, s: Pick<UnitsSnapshot, "piecesPerBox" | "sqftPerBox">): Fraction {
  const f = milliPerBox(from, s);
  const t = milliPerBox(to, s);
  return { num: milli * t.num * f.den, den: f.num * t.den };
}

function abs(n: bigint) {
  return n < 0n ? -n : n;
}

/** Half-up rounding of a fraction to an integer (for display only). */
function roundHalfUp({ num, den }: Fraction): bigint {
  const sign = num < 0n !== den < 0n ? -1n : 1n;
  const n = abs(num);
  const d = abs(den);
  return sign * ((n * 2n + d) / (d * 2n));
}

export interface Converted {
  /** Exact value in milli-units of the target unit, or null if not exact. */
  milli: number | null;
  /** Rounded value for display ("≈"), always present. */
  approxMilli: number;
  exact: boolean;
}

export function convertMilli(
  milli: number,
  from: Unit,
  to: Unit,
  s: Pick<UnitsSnapshot, "piecesPerBox" | "sqftPerBox">,
): Converted {
  if (!Number.isSafeInteger(milli)) throw new Error("Quantity out of range");
  const frac = convertFraction(BigInt(milli), from, to, s);
  const exact = frac.num % frac.den === 0n;
  const approx = roundHalfUp(frac);
  const toNumber = (v: bigint) => {
    if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < -BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Quantity out of range");
    return Number(v);
  };
  return { milli: exact ? toNumber(frac.num / frac.den) : null, approxMilli: toNumber(approx), exact };
}

// ── Entered quantity → primary unit ──────────────────────────────────────

export type ConversionErrorCode = "invalid-number" | "unit-not-allowed" | "too-many-decimals" | "not-positive" | "inexact";

export class ConversionError extends Error {
  constructor(
    readonly code: ConversionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ConversionError";
  }
}

export interface EnteredQuantity {
  qty: string;
  unit: Unit;
}

export interface ConvertedEntry {
  entered: EnteredQuantity;
  /** Exact quantity in milli-units of the primary unit. */
  primaryMilli: number;
  snapshot: UnitsSnapshot;
}

function decimalsOf(qty: string): number {
  return qty.includes(".") ? qty.split(".")[1]!.length : 0;
}

/**
 * Validate and convert a user-entered quantity to the product's primary
 * unit. Enforces: valid decimal, unit enabled for the product, decimal
 * places within the unit's precision, > 0, and an exact conversion.
 */
export function convertEntry(
  entry: EnteredQuantity,
  units: UnitConfig,
  unitsVersion: number,
): ConvertedEntry {
  const qty = entry.qty.trim();
  if (!decimalPattern().test(qty)) {
    throw new ConversionError("invalid-number", `"${entry.qty}" is not a valid quantity.`);
  }
  const enabled = [units.primary, ...units.alternatives];
  if (!enabled.includes(entry.unit)) {
    throw new ConversionError("unit-not-allowed", `${UNIT_LABEL[entry.unit].many} can't be used for this product.`);
  }
  const allowed = units.precision[entry.unit];
  if (decimalsOf(qty) > allowed) {
    throw new ConversionError(
      "too-many-decimals",
      allowed === 0
        ? `${UNIT_LABEL[entry.unit].many} must be a whole number for this product.`
        : `At most ${allowed} decimal place(s) allowed for ${UNIT_LABEL[entry.unit].many}.`,
    );
  }
  const milli = decimalToMilli(qty);
  if (milli <= 0) throw new ConversionError("not-positive", "Quantity must be greater than 0.");

  const snapshot = snapshotOf(units, unitsVersion);
  const result = convertMilli(milli, entry.unit, units.primary, snapshot);
  if (!result.exact || result.milli === null) {
    throw new ConversionError(
      "inexact",
      `${formatQuantity(milli, entry.unit)} is ≈ ${formatQuantity(result.approxMilli, units.primary)}, ` +
        `which can't be stored exactly. Enter the quantity in ${UNIT_LABEL[units.primary].many}` +
        (suggestion(milli, entry.unit, units) ?? "."),
    );
  }
  return { entered: { qty, unit: entry.unit }, primaryMilli: result.milli, snapshot };
}

/**
 * Smallest quantity of `unit` (in milli, respecting the unit's precision)
 * that converts exactly to the primary unit. Exact quantities are exactly
 * its multiples, so this also tells the UI what can be entered.
 */
export function exactStepMilli(unit: Unit, units: UnitConfig): number | null {
  const precisionStep = 10 ** (3 - units.precision[unit]);
  for (let k = 1; k <= 100_000; k++) {
    const m = precisionStep * k;
    if (convertMilli(m, unit, units.primary, units).exact) return m;
  }
  return null;
}

/** Nearest exact quantities in the entered unit, e.g. ", or use 6 or 12 pieces." */
function suggestion(milli: number, unit: Unit, units: UnitConfig): string | null {
  const step = exactStepMilli(unit, units);
  if (!step) return null;
  const lower = Math.floor(milli / step) * step;
  const options = [lower, lower + step].filter((v) => v > 0).map(milliToDecimal);
  return options.length ? `, or use ${options.join(" or ")} ${UNIT_LABEL[unit].many}.` : null;
}

// ── Display ──────────────────────────────────────────────────────────────

export function formatQuantity(milli: number, unit: Unit): string {
  const n = milliToDecimal(milli);
  const label = n === "1" ? UNIT_LABEL[unit].one : UNIT_LABEL[unit].many;
  return `${n} ${label}`;
}

/** "2.5 boxes = 20 pieces = 30 sq ft" (≈ for inexact equivalents). */
export function describeEquivalents(primaryMilli: number, units: UnitConfig): string {
  const parts = [formatQuantity(primaryMilli, units.primary)];
  for (const u of units.alternatives) {
    const c = convertMilli(primaryMilli, units.primary, u, units);
    parts.push(`${c.exact ? "" : "≈ "}${formatQuantity(c.approxMilli, u)}`);
  }
  return parts.join(" = ");
}

export { MILLI };
