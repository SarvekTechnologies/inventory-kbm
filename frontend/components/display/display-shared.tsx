"use client";

import type { LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Field } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { spotLabel, type DisplayLocation } from "@/frontend/queries/display";
import { formatBoxes } from "@/shared/boxes";
import { formatQty, type StockUnit } from "@/shared/catalog";
import { parseQuantity } from "@/shared/inventory-upload";

export function DisplayHeader({ icon: Icon, title, intro, action }: { icon: LucideIcon; title: string; intro: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Icon className="size-6 text-primary" aria-hidden /> {title}
        </h1>
        <p className="text-muted">{intro}</p>
      </div>
      {action}
    </header>
  );
}

/** "70 pieces (11 boxes + 4 pcs)" for boxed tiles; "70 pieces" or "12.5 Sq. Ft." otherwise. */
export function qtyText(qty: number, t: { unit: StockUnit; piecesPerBox: number | null }): string {
  const base = formatQty(qty, t.unit);
  return t.unit === "piece" && t.piecesPerBox && qty >= t.piecesPerBox ? `${base} (${formatBoxes(qty, t.piecesPerBox)})` : base;
}

/** A typed quantity in the tile's unit: whole pieces, or Sq. Ft. with up to 3 decimals. */
export function readDisplayQty(text: string, unit: StockUnit, max: number): number | string {
  const qty = parseQuantity(text);
  if (qty === null) return unit === "piece" ? "Enter the number of pieces." : "Enter the Sq. Ft.";
  if (Number.isNaN(qty)) return "Enter a number, e.g. 3.";
  if (qty <= 0) return "Must be more than 0.";
  if (unit === "piece" && !Number.isInteger(qty)) return "Pieces must be a whole number.";
  if (unit === "sqft" && (String(qty).split(".")[1]?.length ?? 0) > 3) return "At most 3 decimal places.";
  if (qty > max) return `Only ${formatQty(max, unit)} available.`;
  return qty;
}

/** Choose the display area first, then the exact spot inside it. */
export function LocationPicker({
  locations,
  value,
  onChange,
  idPrefix,
}: {
  locations: DisplayLocation[];
  value: string;
  onChange: (locationId: string) => void;
  idPrefix: string;
}) {
  const areas = [...new Set(locations.map((l) => l.area))].sort((a, b) => a.localeCompare(b));
  // The area chosen while no exact spot is picked yet.
  const [chosenArea, setChosenArea] = useState("");
  const area = locations.find((l) => l.id === value)?.area ?? chosenArea;
  const spots = locations.filter((l) => l.area === area);

  function pickArea(next: string) {
    setChosenArea(next);
    const inArea = locations.filter((l) => l.area === next);
    // Only one spot in that area: pick it straight away.
    onChange(inArea.length === 1 ? inArea[0]!.id : "");
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id={`${idPrefix}-area`} label="Display area">
        <Select id={`${idPrefix}-area`} className="h-12 text-base" value={area} onChange={(e) => pickArea(e.target.value)}>
          <option value="">{areas.length ? "Choose…" : "No display areas yet"}</option>
          {areas.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${idPrefix}-spot`} label="Exact location">
        <Select id={`${idPrefix}-spot`} className="h-12 text-base" value={value} disabled={!area} onChange={(e) => onChange(e.target.value)}>
          <option value="">{area ? "Choose…" : "Choose the area first"}</option>
          {spots.map((l) => (
            <option key={l.id} value={l.id}>
              {spotLabel(l)}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
