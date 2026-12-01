/**
 * Text normalisation used for uniqueness checks and matching.
 * Stored alongside the display value as `<field>Norm`.
 */

/** Unicode-normalised, trimmed, lower-cased, whitespace-collapsed. */
export function normalizeText(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

const SIZE_SEPARATOR = /\s*[x×*]\s*/gi;

/** Display form of a tile size: "12 x 18" / "12X18" / "12*18" → "12×18". */
export function formatSizeLabel(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").replace(SIZE_SEPARATOR, "×");
}

/** Matching form of a tile size: "12 × 18" → "12x18". */
export function normalizeSize(value: string): string {
  return normalizeText(formatSizeLabel(value)).replace(/×/g, "x").replace(/\s+/g, "");
}
