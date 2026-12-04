"use client";

import { useState } from "react";
import { ChoiceButtons } from "@/frontend/components/inventory-add/choice-buttons";
import { Button } from "@/frontend/components/ui/button";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { useToast } from "@/frontend/components/ui/toast";
import type { GodownStock, ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { useAdjustStock, useReceiveStock, useTransferStock } from "@/frontend/queries/stock";
import { formatQty, UNIT_LABEL, type StockUnit } from "@/shared/catalog";
import { parseQuantity } from "@/shared/inventory-upload";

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

/**
 * One stock form at a time: receive, correct a count, or move stock between
 * godowns. The database does the work in one transaction and records it in
 * the ledger.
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
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const current = stock.find((s) => s.godownId === godownId)?.qty ?? 0;
  const canConvert = product.unit === "sqft" && product.sqftPerPiece !== null;
  const qtyUnit: StockUnit = action === "adjust" ? product.unit : unit;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!godownId) return setError("Choose a godown.");
    const qty = readQty(qtyText, qtyUnit, action === "adjust");
    if (typeof qty === "string") return setError(qty);
    try {
      if (action === "receive") {
        await receive.mutateAsync({ productId: product.id, godownId, qty, unit, note });
        toast.success(`Added ${formatQty(qty, unit)} of ${product.tileCode}.`);
      } else if (action === "adjust") {
        if (note.trim().length < 3) return setError("Write a short reason, e.g. \"Counted on Monday\".");
        await adjust.mutateAsync({ productId: product.id, godownId, countedQty: qty, reason: note.trim() });
        toast.success(`${product.tileCode}: count set to ${formatQty(qty, product.unit)}.`);
      } else {
        if (!toGodownId) return setError("Choose where to move the stock to.");
        if (toGodownId === godownId) return setError("Choose two different godowns.");
        await transfer.mutateAsync({ productId: product.id, fromGodownId: godownId, toGodownId, qty, unit, note });
        toast.success(`Moved ${formatQty(qty, unit)} of ${product.tileCode}.`);
      }
      setQtyText("");
      setNote("");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="sa-godown" label={action === "transfer" ? "From godown" : "Godown"}>
          <Select id="sa-godown" className="h-12 text-base" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
            <option value="">Choose…</option>
            {godowns.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {action !== "receive" ? ` (${formatQty(stock.find((s) => s.godownId === g.id)?.qty ?? 0, product.unit)})` : ""}
              </option>
            ))}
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

      {action !== "adjust" && canConvert && (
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

      <Field
        id="sa-qty"
        label={action === "adjust" ? `Counted quantity (${UNIT_LABEL[product.unit]})` : `Quantity (${UNIT_LABEL[qtyUnit]})`}
        hint={action === "adjust" && godownId ? `System shows ${formatQty(current, product.unit)} here.` : undefined}
      >
        <Input id="sa-qty" className="h-12 text-base" inputMode="decimal" autoComplete="off" value={qtyText} onChange={(e) => setQtyText(e.target.value)} />
      </Field>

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
