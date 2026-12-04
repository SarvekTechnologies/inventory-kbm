"use client";

import { useState } from "react";
import { ChoiceButtons } from "@/frontend/components/inventory-add/choice-buttons";
import { BoxQtyInput, EMPTY_BOX_QTY, readBoxQty, type BoxQty } from "@/frontend/components/products/box-qty-input";
import { Button } from "@/frontend/components/ui/button";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { useToast } from "@/frontend/components/ui/toast";
import type { GodownStock, ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { useAdjustStock, useReceiveStock, useTransferStock } from "@/frontend/queries/stock";
import { effectiveBoxSize, formatBoxes } from "@/shared/boxes";
import { formatQty, UNIT_LABEL, type StockUnit } from "@/shared/catalog";
import { parseQuantity } from "@/shared/inventory-upload";

/** Pieces go on display through Display Area → Transfer to display. */
export type StockAction = "receive" | "adjust" | "transfer";

export const ACTION_LABEL: Record<StockAction, string> = {
  receive: "Receive stock",
  adjust: "Correct a count",
  transfer: "Move between godowns",
};

/** Checks a typed quantity for a unit; returns the number or an error message. */
function readQty(text: string, unit: StockUnit, allowZero: boolean): number | string {
  const qty = parseQuantity(text);
  if (qty === null) return "Enter a quantity.";
  if (Number.isNaN(qty)) return "Enter a number, e.g. 25.";
  if (qty < 0 || (!allowZero && qty === 0)) return allowZero ? "Can't be below 0." : "Must be more than 0.";
  if (unit === "piece" && !Number.isInteger(qty)) return "Pieces must be a whole number.";
  if (unit === "sqft" && (String(qty).split(".")[1]?.length ?? 0) > 3) return "At most 3 decimal places.";
  return qty;
}

/** Stock in this tile's own words: "10 boxes + 3 pcs" for boxed piece tiles. */
export function showQty(qty: number, product: Pick<ProductRow, "unit" | "piecesPerBox">): string {
  return product.unit === "piece" && product.piecesPerBox ? formatBoxes(qty, product.piecesPerBox) : formatQty(qty, product.unit);
}

/**
 * One stock form at a time: receive, correct a count, move stock between
 * godowns. The database does the
 * work in one transaction.
 */
export function StockActionForm({
  product,
  stock,
  action,
  onDone,
}: {
  product: ProductRow;
  stock: GodownStock[];
  action: StockAction;
  onDone?: () => void;
}) {
  const toast = useToast();
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");
  const receive = useReceiveStock();
  const adjust = useAdjustStock();
  const transfer = useTransferStock();
  const pending = receive.isPending || adjust.isPending || transfer.isPending;

  const [godownId, setGodownId] = useState("");
  const [toGodownId, setToGodownId] = useState("");
  const [unit, setUnit] = useState<StockUnit>(product.unit);
  const [qtyText, setQtyText] = useState("");
  const [boxQty, setBoxQty] = useState<BoxQty>(EMPTY_BOX_QTY);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const here = stock.find((s) => s.godownId === godownId);
  const current = here?.qty ?? 0;
  const onDisplay = here?.displayQty ?? 0;
  const canConvert = product.unit === "sqft" && product.sqftPerPiece !== null;
  const fixedUnit = action === "adjust";
  const qtyUnit: StockUnit = fixedUnit ? product.unit : unit;
  // Boxed tiles counted in pieces: type boxes + loose pieces.
  const ppb = product.piecesPerBox;
  const useBoxes = qtyUnit === "piece" && product.unit === "piece" && ppb !== null;
  const allowZero = action === "adjust";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!godownId) return setError("Choose a godown.");
    const qty = useBoxes && ppb ? readBoxQty(boxQty, ppb, allowZero) : readQty(qtyText, qtyUnit, allowZero);
    if (typeof qty === "string") return setError(qty);
    try {
      if (action === "receive") {
        await receive.mutateAsync({ productId: product.id, godownId, qty, unit: qtyUnit, note });
        toast.success(`Added ${useBoxes ? showQty(qty, product) : formatQty(qty, qtyUnit)} of ${product.tileCode}.`);
      } else if (action === "adjust") {
        if (note.trim().length < 3) return setError("Write a short reason, e.g. \"Counted on Monday\".");
        await adjust.mutateAsync({ productId: product.id, godownId, countedQty: qty, reason: note.trim() });
        toast.success(`${product.tileCode}: count set to ${showQty(qty, product)}.`);
      } else {
        if (!toGodownId) return setError("Choose where to move the stock to.");
        if (toGodownId === godownId) return setError("Choose two different godowns.");
        await transfer.mutateAsync({ productId: product.id, fromGodownId: godownId, toGodownId, qty, unit: qtyUnit, note });
        toast.success(`Moved ${useBoxes ? showQty(qty, product) : formatQty(qty, qtyUnit)} of ${product.tileCode}.`);
      }
      setQtyText("");
      setBoxQty(EMPTY_BOX_QTY);
      setNote("");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    }
  }

  const label =
    action === "adjust"
      ? "Counted quantity in this godown"
      : useBoxes
        ? "Quantity"
        : `Quantity (${UNIT_LABEL[qtyUnit]})`;
  const hint =
    action === "adjust" && godownId
      ? `System shows ${showQty(current, product)} here.`
      : action === "transfer" && godownId && onDisplay > 0
        ? `${showQty(onDisplay, product)} is on display here and stays.`
        : undefined;

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="sa-godown" label={action === "transfer" ? "From godown" : "Godown"}>
          <Select id="sa-godown" className="h-12 text-base" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
            <option value="">Choose…</option>
            {godowns.map((g) => {
              const s = stock.find((x) => x.godownId === g.id);
              return (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {action !== "receive" ? ` (${showQty(s?.qty ?? 0, product)}${s?.displayQty ? `, ${showQty(s.displayQty, product)} on display` : ""})` : ""}
                </option>
              );
            })}
          </Select>
        </Field>
        {action === "transfer" && (
          <Field id="sa-to" label="To godown">
            <Select id="sa-to" className="h-12 text-base" value={toGodownId} onChange={(e) => setToGodownId(e.target.value)}>
              <option value="">Choose…</option>
              {godowns
                .filter((g) => g.id !== godownId)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
      </div>

      {!fixedUnit && canConvert && (
        <ChoiceButtons<StockUnit>
          label="Quantity in"
          name="sa-unit"
          value={unit}
          onChange={setUnit}
          options={[
            { value: "sqft", label: UNIT_LABEL.sqft },
            { value: "piece", label: UNIT_LABEL.piece },
          ]}
        />
      )}

      {useBoxes && ppb ? (
        <BoxQtyInput
          id="sa-qty"
          label={label}
          value={boxQty}
          onChange={setBoxQty}
          size={{ ...effectiveBoxSize(product, product.sizeLabel), piecesPerBox: ppb }}
          hint={hint}
        />
      ) : (
        <Field id="sa-qty" label={label} hint={hint}>
          <Input id="sa-qty" className="h-12 text-base" inputMode="decimal" autoComplete="off" value={qtyText} onChange={(e) => setQtyText(e.target.value)} />
        </Field>
      )}

      <Field id="sa-note" label={action === "adjust" ? "Reason" : "Note (optional)"}>
        <Input id="sa-note" className="h-12 text-base" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {error && (
        <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" loading={pending} className="self-start">
        {ACTION_LABEL[action]}
      </Button>
    </form>
  );
}
