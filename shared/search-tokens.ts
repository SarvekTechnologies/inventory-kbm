import { normalizeText } from "./normalize";

/**
 * Prefix tokens for Firestore `array-contains` search (Phase 7).
 * Firestore has no substring search, so we index every prefix of the tile
 * code (with and without punctuation) and of each word of the name,
 * company and size. "AT-4521" → a, at, at-, at-4 … and a, at, at4, at45 …
 */
const MAX_PREFIX = 20;

function prefixes(word: string, out: Set<string>) {
  for (let i = 1; i <= Math.min(word.length, MAX_PREFIX); i++) out.add(word.slice(0, i));
}

export function normalizeSearchTerm(term: string): string {
  return normalizeText(term);
}

export function buildSearchTokens(fields: {
  tileCode: string;
  name: string;
  companyName: string;
  sizeLabel: string;
}): string[] {
  const tokens = new Set<string>();
  const code = normalizeText(fields.tileCode);
  prefixes(code, tokens);
  prefixes(code.replace(/[^a-z0-9]/g, ""), tokens);
  for (const part of code.split(/[^a-z0-9]+/)) if (part) prefixes(part, tokens);

  for (const text of [fields.name, fields.companyName]) {
    for (const word of normalizeText(text).split(/[^\p{L}\p{N}]+/u)) if (word) prefixes(word, tokens);
  }
  const size = normalizeText(fields.sizeLabel).replace(/×/g, "x").replace(/\s+/g, "");
  if (size) prefixes(size, tokens);

  return [...tokens].sort();
}
