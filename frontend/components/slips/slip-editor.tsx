"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ProductFinder } from "@/frontend/components/products/product-finder";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { fetchProduct, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { useCreateSlip, useUpdateSlip, type SlipDetail } from "@/frontend/queries/slips";
import { describeBoxSize, splitBoxes, totalPieces } from "@/shared/boxes";
import { isUuid, UNIT_LABEL, type StockUnit } from "@/shared/catalog";
import { checkSlipLines, MAX_SLIP_LINES, normalizeVehicle, usesBoxes, type SlipLineDraft } from "@/shared/slips";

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
 * for each, then send it to the admin (or keep it as a draft). Stock is not
 * touched until an admin finalizes the slip.
 */
export function SlipEditor({ area, slip, onSaved }: { area: "admin" | "staff"; slip?: SlipDetail; onSaved?: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");
  const create = useCreateSlip();
  const update = useUpdateSlip();

  const [lines, setLines] = useState<SlipLineDraft[]>(() =>
    (slip?.lines ?? []).map((l) => {
      // Saved in pieces; shown again as boxes + loose pieces for boxed tiles.
      const boxed = l.unit === "piece" && l.stockUnit === "piece" && l.piecesPerBox;
      const split = boxed ? splitBoxes(l.qty, l.piecesPerBox) : null;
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
        qtyText: split ? (split.loose ? String(split.loose) : "") : String(l.qty),
        unit: l.unit,
      };
    }),
  );
  const [customerName, setCustomerName] = useState(slip?.customerName ?? "");
  const [vehicleNo, setVehicleNo] = useState(slip?.vehicleNo ?? "");
  const [notes, setNotes] = useState(slip?.notes ?? "");
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const [formError, setFormError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  // One godown? Pick it for every line automatically.
  const onlyGodown = godowns.length === 1 ? godowns[0]!.id : "";

  // "Add to a new slip" from the inventory page: ?product=<id>
  const prefilled = useRef(false);
  useEffect(() => {
    const id = params.get("product");
    if (slip || prefilled.current || !isUuid(id)) return;
    prefilled.current = true;
    void fetchProduct(id).then((p) => {
      if (p) setLines((ls) => (ls.length ? ls : [lineFrom(p, onlyGodown)]));
    });
  }, [params, slip, onlyGodown]);

  const patch = (key: string, change: Partial<SlipLineDraft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));

  async function save(submit: boolean) {
    setFormError(null);
    const checked = checkSlipLines(lines.map((l) => (l.godownId || !onlyGodown ? l : { ...l, godownId: onlyGodown })));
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

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">Tiles on this slip</h2>
        {lines.length === 0 ? (
          <p className="text-muted">No tiles yet. Tap “Add a tile”.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {lines.map((l, i) => {
              const convertible = l.stockUnit === "sqft" && l.sqftPerPiece !== null;
              const boxed = usesBoxes(l);
              const err = errors.get(l.key);
              const b = Number(l.boxesText || 0);
              const lo = Number(l.qtyText || 0);
              const total = boxed && Number.isFinite(b) && Number.isFinite(lo) ? totalPieces(b, lo, l.piecesPerBox ?? null) : null;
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
                    <Select aria-label={`Godown for ${l.tileCode}`} className="h-12 text-base" value={l.godownId || onlyGodown} onChange={(e) => patch(l.key, { godownId: e.target.value })}>
                      <option value="">Choose godown…</option>
                      {godowns.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </Select>
                    {boxed && (
                      <Input aria-label={`Boxes of ${l.tileCode}`} className="h-12 text-base" inputMode="numeric" placeholder="Boxes" value={l.boxesText ?? ""} onChange={(e) => patch(l.key, { boxesText: e.target.value })} />
                    )}
                    <Input
                      aria-label={boxed ? `Loose pieces of ${l.tileCode}` : `Quantity of ${l.tileCode}`}
                      className="h-12 text-base"
                      inputMode="decimal"
                      placeholder={boxed ? "Loose pieces" : "Quantity"}
                      value={l.qtyText}
                      onChange={(e) => patch(l.key, { qtyText: e.target.value })}
                    />
                    {boxed ? null : convertible ? (
                      <Select aria-label={`Unit for ${l.tileCode}`} className="h-12 text-base" value={l.unit} onChange={(e) => patch(l.key, { unit: e.target.value as StockUnit })}>
                        <option value="sqft">{UNIT_LABEL.sqft}</option>
                        <option value="piece">{UNIT_LABEL.piece}</option>
                      </Select>
                    ) : (
                      <span className="flex h-12 items-center px-2 text-muted">{UNIT_LABEL[l.stockUnit]}</span>
                    )}
                  </div>
                  {boxed && total !== null && total > 0 && (
                    <p className="mt-2 text-sm text-muted">= {total.toLocaleString("en-IN")} pieces</p>
                  )}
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
            setLines((ls) => [...ls, lineFrom(p, onlyGodown)]);
            setPicking(false);
          }}
        />
      </Dialog>
    </div>
  );
}
