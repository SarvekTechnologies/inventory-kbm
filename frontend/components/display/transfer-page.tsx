"use client";

import { ArrowRight, MonitorUp, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DisplayHeader, LocationPicker, qtyText, readDisplayQty } from "@/frontend/components/display/display-shared";
import { ProductFinder } from "@/frontend/components/products/product-finder";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { locationLabel, useDisplayLocations, useTransferToDisplay } from "@/frontend/queries/display";
import { useProduct, useProductStock, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { UNIT_LABEL } from "@/shared/catalog";

/** Admin: take pieces out of a godown and put them on display. */
export function TransferToDisplayPage() {
  const [picked, setPicked] = useState<ProductRow | null>(null);
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <DisplayHeader
        icon={MonitorUp}
        title="Transfer to display"
        intro="Move pieces from a godown to a display location. Any number of pieces can go — a full box is not needed."
      />
      {picked ? (
        <TransferForm key={picked.id} productId={picked.id} onChangeTile={() => setPicked(null)} />
      ) : (
        <Card className="p-4">
          <h2 className="mb-3 text-lg font-semibold">1. Find the tile</h2>
          <ProductFinder onPick={setPicked} autoFocus />
        </Card>
      )}
    </div>
  );
}

function TransferForm({ productId, onChangeTile }: { productId: string; onChangeTile: () => void }) {
  const toast = useToast();
  const product = useProduct(productId);
  const stock = useProductStock(productId);
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");
  const locations = (useDisplayLocations().data ?? []).filter((l) => l.active);
  const transfer = useTransferToDisplay();

  const [godownId, setGodownId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [qtyText_, setQtyText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<number | null>(null);

  if (product.isPending || !product.data) return <Skeleton className="h-64" />;
  const p = product.data;
  // Godown stock that can move (old-style display marks, if any, stay put).
  const available = (gid: string) => {
    const s = stock.data?.find((x) => x.godownId === gid);
    return s ? s.qty - s.displayQty : 0;
  };
  const free = godownId ? available(godownId) : 0;
  const location = locations.find((l) => l.id === locationId);
  const godownName = godowns.find((g) => g.id === godownId)?.name ?? "";

  function review(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!godownId) return setError("Choose the godown the pieces come from.");
    if (!locationId) return setError("Choose the display area and exact location.");
    const qty = readDisplayQty(qtyText_, p.unit, free);
    if (typeof qty === "string") return setError(qty);
    setReviewing(qty);
  }

  async function confirm() {
    if (reviewing === null) return;
    try {
      const res = await transfer.mutateAsync({ productId: p.id, godownId, locationId, qty: reviewing, note: note.trim() });
      toast.success(`${res.txn_no}: ${qtyText(reviewing, p)} of ${p.tileCode} moved to ${location ? locationLabel(location) : "display"}.`);
      setReviewing(null);
      setQtyText("");
      setNote("");
    } catch (err) {
      setReviewing(null);
      setError(err instanceof Error ? err.message : "Could not transfer. Try again.");
    }
  }

  return (
    <Card className="flex flex-col gap-5 p-4">
      <TileSummary product={p} onChange={onChangeTile} />

      {reviewing === null ? (
        <form onSubmit={review} className="flex flex-col gap-4" noValidate>
          <h2 className="text-lg font-semibold">2. From where, to where, how many</h2>
          <Field
            id="td-godown"
            label="Source godown"
            hint={godownId ? `Available in ${godownName}: ${qtyText(free, p)}` : "Shows what each godown has."}
          >
            <Select id="td-godown" className="h-12 text-base" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              <option value="">Choose…</option>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({qtyText(available(g.id), p)})
                </option>
              ))}
            </Select>
          </Field>
          {locations.length === 0 ? (
            <p className="rounded-control bg-warning-soft px-3 py-2 text-warning">
              No display locations yet.{" "}
              <Link href="/admin/display/locations" className="font-medium underline">
                Add one first
              </Link>
              .
            </p>
          ) : (
            <LocationPicker locations={locations} value={locationId} onChange={setLocationId} idPrefix="td" />
          )}
          <Field
            id="td-qty"
            label={p.unit === "piece" ? "Pieces to transfer" : `Quantity (${UNIT_LABEL.sqft})`}
            hint={p.piecesPerBox ? `1 box = ${p.piecesPerBox} pieces. Any number works, e.g. 1, 2 or 3.` : undefined}
          >
            <Input id="td-qty" className="h-12 text-base" inputMode="decimal" autoComplete="off" value={qtyText_} onChange={(e) => setQtyText(e.target.value)} />
          </Field>
          <Field id="td-note" label="Note (optional)">
            <Input id="td-note" className="h-12 text-base" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {error && (
            <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="self-start" disabled={!locations.length}>
            Review transfer
          </Button>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">3. Check and confirm</h2>
          <div className="grid gap-3 rounded-card border border-border p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
            <div>
              <p className="text-sm text-muted">From godown</p>
              <p className="font-semibold">{godownName}</p>
              <p className="text-sm tabular-nums">
                {qtyText(free, p)} → {qtyText(free - reviewing, p)}
              </p>
            </div>
            <ArrowRight className="hidden size-5 text-muted sm:block" aria-hidden />
            <div>
              <p className="text-sm text-muted">To display</p>
              <p className="font-semibold">{location ? locationLabel(location) : ""}</p>
              <p className="text-sm tabular-nums">+ {qtyText(reviewing, p)}</p>
            </div>
          </div>
          <p className="text-sm text-muted">
            Total stock stays {qtyText(p.totalQty + p.displayTotal, p)}: godown {qtyText(p.totalQty - reviewing, p)} + display{" "}
            {qtyText(p.displayTotal + reviewing, p)}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" loading={transfer.isPending} onClick={() => void confirm()}>
              Confirm transfer
            </Button>
            <Button variant="outline" size="lg" disabled={transfer.isPending} onClick={() => setReviewing(null)}>
              Back
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function TileSummary({ product: p, onChange }: { product: ProductRow; onChange: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ProductThumb src={productImageUrl(p.imagePath)} alt="" className="size-16" zoomSrc={productImageUrl(p.imagePath, "full")} zoomCaption={p.tileCode} />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold">{p.tileCode}</p>
        <p className="text-sm text-muted">
          {p.companyName} · {p.sizeLabel}
        </p>
        <p className="text-sm tabular-nums">
          Godowns {qtyText(p.totalQty, p)} · Display {qtyText(p.displayTotal, p)} · Total {qtyText(p.totalQty + p.displayTotal, p)}
        </p>
      </div>
      <Button variant="outline" onClick={onChange}>
        <X className="size-4" aria-hidden /> Choose another tile
      </Button>
    </div>
  );
}
