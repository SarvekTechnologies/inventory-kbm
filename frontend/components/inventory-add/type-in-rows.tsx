"use client";

import { ImagePlus, Plus, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import {
  applyFirstToAll,
  copyFromAbove,
  editConversion,
  followFirst,
  hasConversion,
  rememberConversion,
  type Conversion,
  type ConversionCells,
  type ConversionPatch,
} from "@/frontend/lib/conversion-fill";
import { parsePastedLines, type EntryUnit } from "@/shared/inventory-upload";

/** Box size cells (Pcs per box, Sq ft per box) auto-fill: see conversion-fill.ts. */
export interface TypeRow extends ConversionCells {
  key: string;
  tileCode: string;
  boxes: string;
  quantity: string;
  photo: File | null;
}

export const newTypeRow = (conversion: ConversionCells = followFirst(undefined)): TypeRow => ({
  key: crypto.randomUUID(),
  tileCode: "",
  boxes: "",
  quantity: "",
  ...conversion,
  photo: null,
});

/** Nothing entered. Auto-filled box sizes alone don't count. */
export const isBlankTypeRow = (r: TypeRow) => !r.tileCode.trim() && !r.boxes.trim() && !r.quantity.trim() && !r.photo;

/** Conversion already saved on a tile, looked up by tile code. */
export type SavedConversion = (tileCode: string) => { piecesPerBox: number | null; sqftPerBox: number | null } | undefined;

const describeConversion = (c: Conversion) =>
  [c.piecesPerBox.trim() && `1 box = ${c.piecesPerBox.trim()} pcs`, c.sqftPerBox.trim() && `${c.sqftPerBox.trim()} sq ft`]
    .filter(Boolean)
    .join(", ");

/** Column layout by how many number columns are shown. */
const GRIDS = {
  1: "sm:grid-cols-[2rem_minmax(0,1.5fr)_repeat(1,minmax(0,0.8fr))_auto_auto]",
  2: "sm:grid-cols-[2rem_minmax(0,1.5fr)_repeat(2,minmax(0,0.8fr))_auto_auto]",
  4: "sm:grid-cols-[2rem_minmax(0,1.5fr)_repeat(4,minmax(0,0.8fr))_auto_auto]",
} as const;

/**
 * One line per tile code: code, boxes, loose quantity, box size (for new
 * tiles) and an optional photo. The unit is chosen once for all rows.
 * Pasting several lines (e.g. copied from Excel) into a tile-code box adds
 * one row per line.
 */
export function TypeInRows({
  rows,
  onChange,
  unit,
  withPieces,
  saved,
  lastUsed,
  disabled,
}: {
  rows: TypeRow[];
  onChange: (rows: TypeRow[]) => void;
  /** Saved conversion for a typed tile code (it wins over copied values). */
  saved: SavedConversion;
  /** Last box size used in this browser tab. */
  lastUsed: Conversion | null;
  /** The one unit chosen in "Choose for all rows"; every row uses it. */
  unit: EntryUnit;
  /** Box: also count pieces (boxes + loose pieces, with pieces per box). */
  withPieces: boolean;
  disabled?: boolean;
}) {
  const fileInputs = useRef(new Map<string, HTMLInputElement>());
  // After row 1's box size changes: how many rows keep different values of their own.
  const [askApply, setAskApply] = useState(0);
  // Box + Piece: boxes, loose pieces, pieces per box, Sq. Ft. per box. Box only: boxes, Sq. Ft. per box.
  // Piece / Bag: one number column.
  const box = unit === "box";
  const pieces = box && withPieces;
  const GRID = GRIDS[pieces ? 4 : box ? 2 : 1];
  const looseLabel = box ? "Loose pieces" : unit === "bag" ? "Bags" : "Pieces";

  const update = (key: string, patch: Partial<TypeRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => {
    const left = rows.filter((r) => r.key !== key);
    onChange(left.length ? left : [newTypeRow(followFirst(rows[0]))]);
    if (left.length < 2) setAskApply(0);
  };
  function editBoxSize(index: number, patch: ConversionPatch) {
    const next = editConversion(rows, index, patch);
    onChange(next.rows);
    const edited = next.rows[index];
    if (edited) rememberConversion(edited);
    if (index === 0) setAskApply(next.differing);
  }
  const anyTyped = rows.some((r) => r.convTyped || r.convOwn);
  const offerLast = lastUsed && !anyTyped && !hasConversion(rows[0]) ? lastUsed : null;

  function onPaste(key: string, event: React.ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");
    if (!/\r?\n/.test(text.trim())) return; // single value: normal paste
    event.preventDefault();
    const pasted = parsePastedLines(text).map((p) => ({
      ...newTypeRow(followFirst(rows[0])),
      tileCode: p.tileCode,
      quantity: p.quantity === null || Number.isNaN(p.quantity) ? "" : String(p.quantity),
    }));
    const index = rows.findIndex((r) => r.key === key);
    const before = rows.slice(0, index);
    const after = rows.slice(index + 1).filter((r) => !isBlankTypeRow(r));
    onChange([...before, ...pasted, ...after, newTypeRow(followFirst(rows[0]))]);
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {pieces ? (
          <>
            Enter Boxes and Loose pieces. The box size typed in row 1 fills the rows below, and each new row copies the one
            above; change any row on its own if a tile differs. Tiles that already have a box size use theirs (shown as
            &ldquo;saved&rdquo;). Sq. Ft. is worked out from the size when left empty.
          </>
        ) : box ? (
          "Enter whole boxes. Sq. Ft. per box is optional (information only). Existing items keep their own unit."
        ) : unit === "bag" ? (
          "Enter the number of bags. Bags have no conversion."
        ) : (
          "Enter the number of pieces. Piece items have no conversion."
        )}
      </p>
      {pieces && offerLast && (
        <p className="flex flex-wrap items-center gap-2 rounded-control bg-surface-muted px-3 py-2 text-sm">
          <span>
            Last used box size: <strong>{describeConversion(offerLast)}</strong>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => onChange(rows.map((r) => ({ ...r, ...followFirst(offerLast) })))}
          >
            Use for all rows
          </Button>
        </p>
      )}
      {pieces && askApply > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-control bg-warning-soft px-3 py-2 text-sm">
          <span>
            Row 1 box size is now <strong>{(rows[0] && describeConversion(rows[0])) || "empty"}</strong>. {askApply}{" "}
            {askApply === 1 ? "row has a different box size of its own" : "rows have different box sizes of their own"}.
          </span>
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(applyFirstToAll(rows));
              setAskApply(0);
            }}
          >
            Apply to all rows
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setAskApply(0)}>
            Keep their values
          </Button>
        </div>
      )}
      <div className={`hidden gap-2 px-1 text-xs font-medium text-muted sm:grid ${GRID}`}>
        <span>#</span>
        <span>Tile code</span>
        {box && <span>Boxes</span>}
        {(pieces || !box) && <span>{looseLabel}</span>}
        {pieces && <span>Pcs per box</span>}
        {box && <span>Sq ft per box</span>}
        <span>Photo (optional)</span>
        <span className="sr-only">Remove</span>
      </div>
      <ol className="flex flex-col gap-3 sm:gap-2">
        {rows.map((r, i) => {
          // A copied value gives way to the tile's own saved box size.
          const own = saved(r.tileCode);
          const useSaved = Boolean(own?.piecesPerBox) && !r.convTyped;
          return (
          <li
            key={r.key}
            className={`grid grid-cols-2 gap-2 rounded-card border border-border p-3 sm:items-center sm:border-0 sm:p-0 ${GRID}`}
          >
            <span className="col-span-2 text-sm font-semibold text-muted sm:col-span-1 sm:text-center">{i + 1}</span>
            <Input
              aria-label={`Tile code, row ${i + 1}`}
              placeholder="Tile code"
              value={r.tileCode}
              maxLength={40}
              disabled={disabled}
              autoComplete="off"
              className="col-span-2 h-11 text-base sm:col-span-1"
              onChange={(e) => update(r.key, { tileCode: e.target.value })}
              onPaste={(e) => onPaste(r.key, e)}
            />
            {box && (
            <Input
              aria-label={`Boxes, row ${i + 1}`}
              placeholder="Boxes"
              inputMode="numeric"
              value={r.boxes}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { boxes: e.target.value })}
            />
            )}
            {(pieces || !box) && (
            <Input
              aria-label={`${looseLabel}, row ${i + 1}`}
              placeholder={box ? "Loose" : looseLabel}
              inputMode="decimal"
              value={r.quantity}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { quantity: e.target.value })}
            />
            )}
            {pieces && (
            <Input
              aria-label={`Pieces per box, row ${i + 1}`}
              placeholder={useSaved ? `${own?.piecesPerBox} saved` : "Pcs/box"}
              title={useSaved ? "Saved on this tile. Type to change it for this row." : undefined}
              inputMode="numeric"
              value={useSaved ? "" : r.piecesPerBox}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => editBoxSize(i, { piecesPerBox: e.target.value, ...(useSaved ? { sqftPerBox: "" } : {}) })}
            />
            )}
            {box && (
            <Input
              aria-label={`Sq ft per box, row ${i + 1}`}
              placeholder={useSaved ? `${own?.sqftPerBox ?? "size"} saved` : "Sq ft/box"}
              title={useSaved ? "Saved on this tile. Type to change it for this row." : undefined}
              inputMode="decimal"
              value={useSaved ? "" : r.sqftPerBox}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) =>
                editBoxSize(i, { sqftPerBox: e.target.value, ...(useSaved ? { piecesPerBox: String(own?.piecesPerBox ?? "") } : {}) })
              }
            />
            )}
            <div className="flex min-w-0 items-center gap-1">
              <input
                ref={(el) => {
                  if (el) fileInputs.current.set(r.key, el);
                  else fileInputs.current.delete(r.key);
                }}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => update(r.key, { photo: e.target.files?.[0] ?? null })}
              />
              {r.photo ? (
                <span className="flex min-w-0 items-center gap-1 rounded-control bg-surface-muted px-2 py-1 text-xs">
                  <span className="max-w-28 truncate" title={r.photo.name}>
                    {r.photo.name}
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    className="rounded p-0.5 hover:bg-border"
                    aria-label={`Remove photo, row ${i + 1}`}
                    onClick={() => {
                      update(r.key, { photo: null });
                      const input = fileInputs.current.get(r.key);
                      if (input) input.value = "";
                    }}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  disabled={disabled}
                  onClick={() => fileInputs.current.get(r.key)?.click()}
                  aria-label={`Add photo, row ${i + 1}`}
                >
                  <ImagePlus className="size-4" aria-hidden /> Photo
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="justify-self-end"
              disabled={disabled}
              aria-label={`Remove row ${i + 1}`}
              onClick={() => remove(r.key)}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="lg" disabled={disabled} onClick={() => onChange([...rows, newTypeRow(copyFromAbove(rows.at(-1), rows.length - 1))])}>
          <Plus className="size-4" aria-hidden /> Add row
        </Button>
        <p className="text-sm text-muted">Tip: copy many tile codes (and quantities) from Excel and paste them into a tile code box.</p>
      </div>
    </div>
  );
}
