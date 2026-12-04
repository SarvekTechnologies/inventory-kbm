"use client";

import { Input } from "@/frontend/components/ui/input";
import { sqftForPieces, totalPieces, type BoxSize } from "@/shared/boxes";
import { parseQuantity } from "@/shared/inventory-upload";

export interface BoxQty {
  boxes: string;
  loose: string;
}

export const EMPTY_BOX_QTY: BoxQty = { boxes: "", loose: "" };

/**
 * Reads "boxes + loose pieces" into a whole number of pieces, using this
 * tile's own pieces per box. Returns an error message instead when invalid.
 */
export function readBoxQty(v: BoxQty, piecesPerBox: number, allowZero: boolean): number | string {
  const boxes = parseQuantity(v.boxes) ?? 0;
  const loose = parseQuantity(v.loose) ?? 0;
  if (!v.boxes.trim() && !v.loose.trim()) return "Enter boxes, loose pieces, or both.";
  if (Number.isNaN(boxes) || Number.isNaN(loose)) return "Enter numbers, e.g. 10 boxes and 3 pieces.";
  if (boxes < 0 || loose < 0) return "Can't be below 0.";
  if (!Number.isInteger(boxes) || !Number.isInteger(loose)) return "Boxes and pieces must be whole numbers.";
  const total = totalPieces(boxes, loose, piecesPerBox);
  if (!allowZero && total === 0) return "Must be more than 0.";
  return total;
}

/** Two boxes side by side, with the worked-out total underneath. */
export function BoxQtyInput({
  id,
  label,
  value,
  onChange,
  size,
  hint,
}: {
  id: string;
  label: string;
  value: BoxQty;
  onChange: (v: BoxQty) => void;
  size: BoxSize & { piecesPerBox: number };
  hint?: string;
}) {
  const boxes = parseQuantity(value.boxes) ?? 0;
  const loose = parseQuantity(value.loose) ?? 0;
  const valid = !Number.isNaN(boxes) && !Number.isNaN(loose);
  const total = valid ? totalPieces(boxes, loose, size.piecesPerBox) : null;
  const sqft = total === null ? null : sqftForPieces(total, size);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-base font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-sm text-muted" htmlFor={`${id}-boxes`}>
          Boxes ({size.piecesPerBox} pcs each)
          <Input
            id={`${id}-boxes`}
            className="h-12 text-base"
            inputMode="numeric"
            autoComplete="off"
            value={value.boxes}
            onChange={(e) => onChange({ ...value, boxes: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm text-muted" htmlFor={`${id}-loose`}>
          Loose pieces
          <Input
            id={`${id}-loose`}
            className="h-12 text-base"
            inputMode="numeric"
            autoComplete="off"
            value={value.loose}
            onChange={(e) => onChange({ ...value, loose: e.target.value })}
          />
        </label>
      </div>
      <p className="text-sm text-muted" aria-live="polite">
        {total !== null && (value.boxes.trim() || value.loose.trim())
          ? `= ${total.toLocaleString("en-IN")} pieces${sqft !== null ? ` (${sqft.toLocaleString("en-IN")} sq ft)` : ""}`
          : hint}
      </p>
    </fieldset>
  );
}
