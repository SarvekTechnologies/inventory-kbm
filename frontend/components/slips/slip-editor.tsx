"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProductFinder } from "@/frontend/components/products/product-finder";
import { showQty } from "@/frontend/components/products/stock-actions";
import { SlipBoxSummaryCard } from "@/frontend/components/slips/slip-box-summary";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { fetchProduct, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { useBatchProductStock, useCreateSlip, useUpdateSlip, type SlipDetail } from "@/frontend/queries/slips";
import { describeBoxSize, splitBoxes, totalPieces } from "@/shared/boxes";
import { isUuid } from "@/shared/catalog";
import {
  checkSlipLines,
  draftToSummaryItem,
  MAX_SLIP_LINES,
  normalizeVehicle,
  selectAvailableGodowns,
  summarizeSlipQuantities,
  usesBoxes,
  type ProductGodownBalance,
  type SlipLineDraft,
} from "@/shared/slips";
import { quantityLabel } from "@/shared/units";

function lineFrom(
  p: Pick<ProductRow, "id" | "tileCode" | "companyName" | "sizeLabel" | "unit" | "sqftPerPiece" | "piecesPerBox">,
  godownId = "",
): SlipLineDraft {
  return {
    key: crypto.randomUUID(),
    productId: p.id,
    tileCode: p.tileCode,
    companyName: p.companyName,
    sizeLabel: p.sizeLabel,
    stockUnit: p.unit,
    sqftPerPiece: p.sqftPerPiece,
    piecesPerBox: p.piecesPerBox,
    godownId,
    boxesText: "",
    qtyText: "",
    unit: p.unit,
  };
}

/**
 * Create or edit a loading slip: add tiles, choose the godown and quantity
 * for each, then send it to the admin (or keep it as a draft). Godowns are
 * filtered per tile to those with free stock (and auto-selected when only one
 * godown has stock). Stock is not touched until an admin finalizes the slip.
 */
export function SlipEditor({ area, slip, onSaved }: { area: "admin" | "staff"; slip?: SlipDetail; onSaved?: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const godownsQuery = useMasterList("godowns");
  const allGodowns = useMemo(() => godownsQuery.data ?? [], [godownsQuery.data]);
  const create = useCreateSlip();
  const update = useUpdateSlip();

  const [lines, setLines] = useState<SlipLineDraft[]>(() =>
    (slip?.lines ?? []).map((l) => {
      // Box + Piece lines are kept in pieces and shown again as boxes + loose pieces.
      const inBoxes = l.unit === "box" && l.stockUnit === "piece" && l.piecesPerBox;
      const qty = inBoxes ? l.qty * l.piecesPerBox! : l.qty;
      const unit = inBoxes ? "piece" : l.unit;
      const boxed = unit === "piece" && l.stockUnit === "piece" && l.piecesPerBox;
      const split = boxed ? splitBoxes(qty, l.piecesPerBox) : null;
      return {
        key: String(l.id),
        productId: l.productId,
        tileCode: l.tileCode,
        companyName: l.companyName,
        sizeLabel: l.sizeLabel,
        stockUnit: l.stockUnit,
        sqftPerPiece: l.sqftPerPiece,
        piecesPerBox: l.piecesPerBox,
        godownId: l.godownId,
        boxesText: split?.boxes ? String(split.boxes) : "",
        qtyText: split ? (split.loose ? String(split.loose) : "") : String(qty),
        unit,
      };
    }),
  );
  const [customerName, setCustomerName] = useState(slip?.customerName ?? "");
  const [vehicleNo, setVehicleNo] = useState(slip?.vehicleNo ?? "");
  const [notes, setNotes] = useState(slip?.notes ?? "");
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [formError, setFormError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const productIds = useMemo(() => lines.map((l) => l.productId), [lines]);
  const stockQuery = useBatchProductStock(productIds, lines.length > 0);
  const stockByProduct = useMemo(() => {
    const map = new Map<string, ProductGodownBalance[]>();
    for (const row of stockQuery.data ?? []) {
      const list = map.get(row.productId);
      if (list) list.push(row);
      else map.set(row.productId, [row]);
    }
    return map;
  }, [stockQuery.data]);
  const stockLoaded = Boolean(stockQuery.data);

  // "Add to a new slip" from the inventory page: ?product=<id>
  const prefilled = useRef(false);
  useEffect(() => {
    const id = params.get("product");
    if (slip || prefilled.current || !isUuid(id)) return;
    prefilled.current = true;
    void fetchProduct(id).then((p) => {
      if (p) setLines((ls) => (ls.length ? ls : [lineFrom(p)]));
    });
  }, [params, slip]);

  const patch = (key: string, change: Partial<SlipLineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));

  async function save(submit: boolean) {
    setFormError(null);
    const resolvedLines = lines.map((l) => {
      if (l.godownId || !stockLoaded) return l;
      const { autoSelectId } = selectAvailableGodowns(allGodowns, stockByProduct.get(l.productId) ?? []);
      return autoSelectId ? { ...l, godownId: autoSelectId } : l;
    });
    const checked = checkSlipLines(resolvedLines);
    setErrors(checked.errors);
    if (lines.length === 0 && !slip?.attachmentPath) return setFormError("Add at least one tile.");
    if (checked.errors.size) return setFormError(checked.errors.get("_form") ?? "Fix the lines marked in red.");
    const fields = { customerName: customerName.trim(), vehicleNo: normalizeVehicle(vehicleNo), notes: notes.trim() };
    try {
      const res = slip
        ? await update.mutateAsync({ id: slip.id, version: slip.version, items: checked.payload, submit, ...fields })
        : await create.mutateAsync({ items: checked.payload, submit, ...fields });
      toast.success(submit ? `Slip ${res.slip_no} sent to the admin.` : `Slip ${res.slip_no} saved.`);
      if (slip && onSaved) onSaved();
      else router.replace(`/${area}/slips/${res.id}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not save the slip.");
    }
  }

  const busy = create.isPending || update.isPending;
  const canSubmit = !slip || slip.status === "draft";

  const godownNameById = useMemo(() => new Map(allGodowns.map((g) => [g.id, g.name])), [allGodowns]);
  const boxSummary = useMemo(() => {
    const summaryItems = lines.map((l) => {
      const resolvedGodownId =
        l.godownId ||
        (stockLoaded
          ? (selectAvailableGodowns(allGodowns, stockByProduct.get(l.productId) ?? [], l.godownId).autoSelectId ?? "")
          : "");
      const godownName = resolvedGodownId ? (godownNameById.get(resolvedGodownId) ?? "") : "";
      return draftToSummaryItem(l, resolvedGodownId, godownName);
    });
    return summarizeSlipQuantities(summaryItems);
  }, [lines, stockLoaded, allGodowns, stockByProduct, godownNameById]);

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">Tiles on this slip</h2>
        {lines.length === 0 ? (
          <p className="text-muted">No tiles yet. Tap “Add a tile”.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {lines.map((l, i) => {
              const boxed = usesBoxes(l);
              const err = errors.get(l.key);
              const b = Number(l.boxesText || 0);
              const lo = Number(l.qtyText || 0);
              const total = boxed && Number.isFinite(b) && Number.isFinite(lo) ? totalPieces(b, lo, l.piecesPerBox ?? null) : null;
              const enteredQty = boxed ? total : Number.isFinite(lo) && l.qtyText.trim() ? lo : null;
              const availability = stockLoaded
                ? selectAvailableGodowns(allGodowns, stockByProduct.get(l.productId) ?? [], l.godownId)
                : null;
              const effectiveGodownId = l.godownId || availability?.autoSelectId || "";
              const chosenOption = availability?.options.find((o) => o.id === effectiveGodownId);
              const autoSelected = Boolean(!l.godownId && availability?.autoSelectId);
              const unitMeta = { unit: l.stockUnit, piecesPerBox: l.piecesPerBox ?? null };
              const overFree = Boolean(
                chosenOption && !chosenOption.unavailable && enteredQty !== null && enteredQty > chosenOption.freeQty,
              );

              return (
                <li key={l.key} className={`rounded-card border p-3 ${err ? "border-danger" : "border-border"}`}>
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <p className="text-base font-semibold">
                      {i + 1}. {l.tileCode}
                      <span className="block text-sm font-normal text-muted">
                        {l.companyName} · {l.sizeLabel}
                        {boxed ? ` · ${describeBoxSize(l.piecesPerBox ?? null, null)}` : ""}
                      </span>
                    </p>
                    <Button variant="ghost" size="icon" aria-label={`Remove ${l.tileCode}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                      <Trash2 className="size-5 text-danger" aria-hidden />
                    </Button>
                  </div>
                  <div className={`grid gap-2 ${boxed ? "sm:grid-cols-[1fr_8rem_8rem]" : "sm:grid-cols-[1fr_10rem_auto]"}`}>
                    <Select
                      aria-label={`Godown for ${l.tileCode}`}
                      className="h-12 text-base"
                      value={effectiveGodownId}
                      disabled={Boolean(availability && availability.options.length === 0)}
                      onChange={(e) => patch(l.key, { godownId: e.target.value })}
                    >
                      {!availability ? (
                        <>
                          {l.godownId ? (
                            <option value={l.godownId}>{allGodowns.find((g) => g.id === l.godownId)?.name ?? "Selected godown"}</option>
                          ) : (
                            <option value="">Checking godown stock…</option>
                          )}
                        </>
                      ) : availability.options.length === 0 ? (
                        <option value="">No stock available in any godown</option>
                      ) : (
                        <>
                          {availability.availableCount > 1 && !effectiveGodownId && (
                            <option value="">Choose godown ({availability.availableCount} with stock)…</option>
                          )}
                          {availability.options.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} ({g.unavailable ? "0 free — out of stock" : `${showQty(g.freeQty, unitMeta)} free`})
                            </option>
                          ))}
                        </>
                      )}
                    </Select>
                    {boxed && (
                      <Input aria-label={`Boxes of ${l.tileCode}`} className="h-12 text-base" inputMode="numeric" placeholder="Boxes" value={l.boxesText ?? ""} onChange={(e) => patch(l.key, { boxesText: e.target.value })} />
                    )}
                    <Input
                      aria-label={boxed ? `Loose pieces of ${l.tileCode}` : `Quantity of ${l.tileCode}`}
                      className="h-12 text-base"
                      inputMode="numeric"
                      placeholder={boxed ? "Loose pieces" : quantityLabel(l.stockUnit)}
                      value={l.qtyText}
                      onChange={(e) => patch(l.key, { qtyText: e.target.value })}
                    />
                    {boxed ? null : <span className="flex h-12 items-center px-2 text-muted">{quantityLabel(l.stockUnit)}</span>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {boxed && total !== null && total > 0 && (
                      <span className="text-muted">= {total.toLocaleString("en-IN")} pieces</span>
                    )}
                    {autoSelected && chosenOption && (
                      <span className="text-muted">Auto-selected (only godown with stock)</span>
                    )}
                    {availability && availability.availableCount === 0 && !l.godownId && (
                      <span className="text-danger">No free stock in any godown (display/damaged stock cannot be loaded).</span>
                    )}
                    {chosenOption?.unavailable && (
                      <span className="text-warning">Selected godown currently has 0 free stock.</span>
                    )}
                    {overFree && chosenOption && (
                      <span className="text-warning">Exceeds free stock here ({showQty(chosenOption.freeQty, unitMeta)} free).</span>
                    )}
                  </div>
                  {err && (
                    <p role="alert" className="mt-2 text-sm text-danger">
                      {err}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <Button variant="outline" size="lg" className="self-start" disabled={lines.length >= MAX_SLIP_LINES} onClick={() => setPicking(true)}>
          <Plus className="size-5" aria-hidden /> Add a tile
        </Button>
      </Card>

      <Card className="grid gap-4 p-4 sm:grid-cols-2">
        <Field id="slip-customer" label="Customer name (optional)">
          <Input id="slip-customer" className="h-12 text-base" maxLength={80} value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
        </Field>
        <Field id="slip-vehicle" label="Vehicle number (optional)">
          <Input id="slip-vehicle" className="h-12 text-base uppercase" maxLength={20} value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field id="slip-notes" label="Notes (optional)">
            <Textarea id="slip-notes" className="text-base" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </Card>

      {lines.length > 0 && <SlipBoxSummaryCard summary={boxSummary} sticky />}

      {formError && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {formError}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canSubmit && (
          <Button size="lg" loading={busy} onClick={() => void save(true)}>
            Send to admin
          </Button>
        )}
        <Button size="lg" variant={canSubmit ? "outline" : "primary"} loading={busy} onClick={() => void save(false)}>
          {canSubmit ? "Save as draft" : "Save changes"}
        </Button>
      </div>

      <Dialog open={picking} onClose={() => setPicking(false)} title="Add a tile" className="max-w-2xl">
        <ProductFinder
          autoFocus
          onPick={(p) => {
            setLines((ls) => [...ls, lineFrom(p)]);
            setPicking(false);
          }}
        />
      </Dialog>
    </div>
  );
}
