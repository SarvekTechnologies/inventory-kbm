"use client";

import { ImagePlus, Plus, Trash2, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { parsePastedLines, STOCK_UNITS, UNIT_LABEL, type StockUnit } from "@/shared/inventory-upload";

export interface TypeRow {
  key: string;
  tileCode: string;
  boxes: string;
  quantity: string;
  /** Box size: needed for new tiles; saved tiles use their own. */
  piecesPerBox: string;
  sqftPerBox: string;
  unit: StockUnit;
  photo: File | null;
}

export const newTypeRow = (unit: StockUnit): TypeRow => ({
  key: crypto.randomUUID(),
  tileCode: "",
  boxes: "",
  quantity: "",
  piecesPerBox: "",
  sqftPerBox: "",
  unit,
  photo: null,
});

export const isBlankTypeRow = (r: TypeRow) =>
  !r.tileCode.trim() && !r.boxes.trim() && !r.quantity.trim() && !r.piecesPerBox.trim() && !r.sqftPerBox.trim() && !r.photo;

const GRID = "sm:grid-cols-[2rem_minmax(0,1.5fr)_repeat(5,minmax(0,0.8fr))_auto_auto]";

/**
 * One line per tile code: code, boxes, loose pieces, unit, box size (for
 * new tiles) and an optional photo.
 * Pasting several lines (e.g. copied from Excel) into a tile-code box adds
 * one row per line.
 */
export function TypeInRows({
  rows,
  onChange,
  defaultUnit,
  disabled,
}: {
  rows: TypeRow[];
  onChange: (rows: TypeRow[]) => void;
  defaultUnit: StockUnit;
  disabled?: boolean;
}) {
  const fileInputs = useRef(new Map<string, HTMLInputElement>());

  const update = (key: string, patch: Partial<TypeRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (key: string) => {
    const left = rows.filter((r) => r.key !== key);
    onChange(left.length ? left : [newTypeRow(defaultUnit)]);
  };

  function onPaste(key: string, event: React.ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");
    if (!/\r?\n/.test(text.trim())) return; // single value: normal paste
    event.preventDefault();
    const pasted = parsePastedLines(text).map((p) => ({
      ...newTypeRow(defaultUnit),
      tileCode: p.tileCode,
      quantity: p.quantity === null || Number.isNaN(p.quantity) ? "" : String(p.quantity),
    }));
    const index = rows.findIndex((r) => r.key === key);
    const before = rows.slice(0, index);
    const after = rows.slice(index + 1).filter((r) => !isBlankTypeRow(r));
    onChange([...before, ...pasted, ...after, newTypeRow(defaultUnit)]);
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Enter Boxes and Loose pieces. Saved tiles use their own conversion (1 box = N pieces) automatically. Pcs/box and Sq
        ft/box are only needed for a tile that has none yet; Sq. Ft. is worked out from the size when left empty.
      </p>
      <div className={`hidden gap-2 px-1 text-xs font-medium text-muted sm:grid ${GRID}`}>
        <span>#</span>
        <span>Tile code</span>
        <span>Boxes</span>
        <span>Loose pieces</span>
        <span>Unit</span>
        <span>Pcs per box</span>
        <span>Sq ft per box</span>
        <span>Photo (optional)</span>
        <span className="sr-only">Remove</span>
      </div>
      <ol className="flex flex-col gap-3 sm:gap-2">
        {rows.map((r, i) => (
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
            <Input
              aria-label={`Boxes, row ${i + 1}`}
              placeholder="Boxes"
              inputMode="numeric"
              value={r.boxes}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { boxes: e.target.value })}
            />
            <Input
              aria-label={`Loose pieces, row ${i + 1}`}
              placeholder="Loose"
              inputMode="decimal"
              value={r.quantity}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { quantity: e.target.value })}
            />
            <Select
              aria-label={`Unit, row ${i + 1}`}
              value={r.unit}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { unit: e.target.value as StockUnit })}
            >
              {STOCK_UNITS.map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABEL[u]}
                </option>
              ))}
            </Select>
            <Input
              aria-label={`Pieces per box, row ${i + 1}`}
              placeholder="Pcs/box"
              inputMode="numeric"
              value={r.piecesPerBox}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { piecesPerBox: e.target.value })}
            />
            <Input
              aria-label={`Sq ft per box, row ${i + 1}`}
              placeholder="Sq ft/box"
              inputMode="decimal"
              value={r.sqftPerBox}
              disabled={disabled}
              className="h-11 text-base"
              onChange={(e) => update(r.key, { sqftPerBox: e.target.value })}
            />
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
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="lg" disabled={disabled} onClick={() => onChange([...rows, newTypeRow(defaultUnit)])}>
          <Plus className="size-4" aria-hidden /> Add row
        </Button>
        <p className="text-sm text-muted">Tip: copy many tile codes (and quantities) from Excel and paste them into a tile code box.</p>
      </div>
    </div>
  );
}
