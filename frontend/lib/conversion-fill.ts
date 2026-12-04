/**
 * Auto-fill rules for the "Pcs per box" / "Sq ft per box" cells of the
 * type-in rows. Only form state — the stock maths stays in shared/.
 *
 * - Row 1 is the source: what is typed there is copied to every row that
 *   still follows it.
 * - A row whose values were changed on their own (`convOwn`) keeps them.
 * - A new row copies the row above it.
 * - `convTyped` marks values the user typed in that row; values that were
 *   only copied give way to a conversion already saved on the tile.
 */

export interface ConversionCells {
  piecesPerBox: string;
  sqftPerBox: string;
  /** Has its own values: no longer follows row 1. */
  convOwn: boolean;
  /** The values were typed in this row (not copied). */
  convTyped: boolean;
}

export type ConversionPatch = Partial<Pick<ConversionCells, "piecesPerBox" | "sqftPerBox">>;
export interface Conversion {
  piecesPerBox: string;
  sqftPerBox: string;
}

const same = (a: Conversion, b: Conversion) => a.piecesPerBox.trim() === b.piecesPerBox.trim() && a.sqftPerBox.trim() === b.sqftPerBox.trim();
const pick = (r: Conversion): Conversion => ({ piecesPerBox: r.piecesPerBox, sqftPerBox: r.sqftPerBox });

/**
 * Change one row's conversion. Editing row 1 copies it to the rows that
 * follow it; `differing` counts rows with their own, different values
 * (so the form can ask whether to change those too).
 */
export function editConversion<R extends ConversionCells>(rows: R[], index: number, patch: ConversionPatch): { rows: R[]; differing: number } {
  if (index !== 0) {
    return { rows: rows.map((r, i) => (i === index ? { ...r, ...patch, convOwn: true, convTyped: true } : r)), differing: 0 };
  }
  const head = rows[0];
  if (!head) return { rows, differing: 0 };
  const first: R = { ...head, ...patch, convTyped: true };
  const source = pick(first);
  let differing = 0;
  const next = rows.map((r, i) => {
    if (i === 0) return first;
    if (!r.convOwn) return { ...r, ...source, convTyped: false };
    if (!same(r, source)) differing++;
    return r;
  });
  return { rows: next, differing };
}

/** "Apply to all rows": every row takes row 1's values and follows it again. */
export function applyFirstToAll<R extends ConversionCells>(rows: R[]): R[] {
  const head = rows[0];
  if (!head) return rows;
  const source = pick(head);
  return rows.map((r, i) => (i === 0 ? r : { ...r, ...source, convOwn: false, convTyped: false }));
}

/** Values for a row added below `above`: a copy that keeps following row 1 only if `above` did. */
export function copyFromAbove(above: ConversionCells | undefined, aboveIndex: number): ConversionCells {
  if (!above) return { piecesPerBox: "", sqftPerBox: "", convOwn: false, convTyped: false };
  return { ...pick(above), convOwn: aboveIndex > 0 && above.convOwn, convTyped: false };
}

/** Rows that follow row 1 (copied values), e.g. for pasted lines or a fresh form. */
export function followFirst(first: Conversion | undefined): ConversionCells {
  return { ...(first ? pick(first) : { piecesPerBox: "", sqftPerBox: "" }), convOwn: false, convTyped: false };
}

export const hasConversion = (c: Conversion | null | undefined): c is Conversion =>
  Boolean(c && (c.piecesPerBox.trim() || c.sqftPerBox.trim()));

// ── Last-used values, kept for this browser tab (sessionStorage) ─────────

const KEY = "kbm:add-inventory:last-conversion";
const listeners = new Set<() => void>();

export function readLastConversion(): string | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function parseLastConversion(raw: string | null): Conversion | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Conversion>;
    const c = { piecesPerBox: String(v.piecesPerBox ?? ""), sqftPerBox: String(v.sqftPerBox ?? "") };
    return hasConversion(c) ? c : null;
  } catch {
    return null;
  }
}

export function rememberConversion(c: Conversion) {
  if (!hasConversion(c)) return;
  try {
    const raw = JSON.stringify(pick(c));
    if (window.sessionStorage.getItem(KEY) === raw) return;
    window.sessionStorage.setItem(KEY, raw);
    listeners.forEach((l) => l());
  } catch {
    // Storage blocked: just don't remember.
  }
}

export function subscribeLastConversion(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
