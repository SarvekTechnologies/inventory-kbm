"use client";

import { ArrowRight, Undo2 } from "lucide-react";
import { useState } from "react";
import { DisplayHeader, LocationPicker, qtyText, readDisplayQty } from "@/frontend/components/display/display-shared";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { cn } from "@/frontend/lib/cn";
import { locationLabel, useDisplayAtLocation, useDisplayLocations, useReturnFromDisplay } from "@/frontend/queries/display";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { UNIT_LABEL } from "@/shared/catalog";

/** Admin: bring displayed pieces back to a godown. */
export function ReturnFromDisplayPage() {
  const toast = useToast();
  const locations = useDisplayLocations().data ?? [];
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");
  const [locationId, setLocationId] = useState("");
  const [productId, setProductId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [qtyText_, setQtyText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<number | null>(null);
  const tiles = useDisplayAtLocation(locationId);
  const returning = useReturnFromDisplay();

  const tile = tiles.data?.find((t) => t.productId === productId);
  const location = locations.find((l) => l.id === locationId);
  const godownName = godowns.find((g) => g.id === godownId)?.name ?? "";

  function pickLocation(id: string) {
    setLocationId(id);
    setProductId("");
    setReviewing(null);
    setError(null);
  }
  function pickTile(id: string, source: string | undefined) {
    setProductId(id);
    setReviewing(null);
    setError(null);
    // Default back to where it came from.
    const g = godowns.find((x) => x.name === source);
    if (g) setGodownId(g.id);
  }

  function review(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!tile) return setError("Choose the tile to return.");
    if (!godownId) return setError("Choose the godown it goes back to.");
    const qty = readDisplayQty(qtyText_, tile.unit, tile.qty);
    if (typeof qty === "string") return setError(qty.startsWith("Only") ? `You can return at most ${qtyText(tile.qty, tile)} — that is what is on display here.` : qty);
    setReviewing(qty);
  }

  async function confirm() {
    if (reviewing === null || !tile) return;
    try {
      const res = await returning.mutateAsync({ productId: tile.productId, locationId, toGodownId: godownId, qty: reviewing, note: note.trim() });
      toast.success(`${res.txn_no}: ${qtyText(reviewing, tile)} of ${tile.tileCode} back in ${godownName}.`);
      setReviewing(null);
      setQtyText("");
      setNote("");
      if (reviewing >= tile.qty) setProductId("");
    } catch (err) {
      setReviewing(null);
      setError(err instanceof Error ? err.message : "Could not return. Try again.");
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <DisplayHeader icon={Undo2} title="Return stock" intro="Bring displayed pieces back to a godown. You can't return more than is on display." />

      <Card className="flex flex-col gap-4 p-4">
        <h2 className="text-lg font-semibold">1. Display location</h2>
        <LocationPicker locations={locations} value={locationId} onChange={pickLocation} idPrefix="rd" />
      </Card>

      {locationId && (
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="text-lg font-semibold">2. Tile</h2>
          {tiles.isPending ? (
            <Skeleton className="h-24" />
          ) : !tiles.data?.length ? (
            <p className="text-muted">Nothing is on display here.</p>
          ) : (
            <ul className="flex flex-col gap-1" aria-label="Tiles on display here">
              {tiles.data.map((t) => (
                <li key={t.productId}>
                  <button
                    type="button"
                    aria-pressed={t.productId === productId}
                    onClick={() => pickTile(t.productId, t.sources[0])}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-control border p-2 text-left hover:border-primary",
                      t.productId === productId ? "border-primary bg-info-soft" : "border-border",
                    )}
                  >
                    <ProductThumb src={productImageUrl(t.imagePath)} alt="" className="size-12" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{t.tileCode}</span>
                      <span className="block text-sm text-muted">
                        {t.companyName} · {t.sizeLabel} · from {t.sources.join(", ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-medium tabular-nums">{qtyText(t.qty, t)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tile && (
        <Card className="flex flex-col gap-4 p-4">
          {reviewing === null ? (
            <form onSubmit={review} className="flex flex-col gap-4" noValidate>
              <h2 className="text-lg font-semibold">3. How many, and to which godown</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id="rd-qty"
                  label={tile.unit === "piece" ? "Pieces to return" : `Quantity (${UNIT_LABEL.sqft})`}
                  hint={`On display here: ${qtyText(tile.qty, tile)}`}
                >
                  <Input id="rd-qty" className="h-12 text-base" inputMode="decimal" autoComplete="off" value={qtyText_} onChange={(e) => setQtyText(e.target.value)} />
                </Field>
                <Field id="rd-godown" label="Back to godown">
                  <Select id="rd-godown" className="h-12 text-base" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
                    <option value="">Choose…</option>
                    {godowns.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field id="rd-note" label="Note (optional)">
                <Input id="rd-note" className="h-12 text-base" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              {error && (
                <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="lg">
                  Review return
                </Button>
                <Button type="button" variant="outline" size="lg" onClick={() => setQtyText(String(tile.qty))}>
                  Return all {qtyText(tile.qty, tile)}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              <h2 className="text-lg font-semibold">4. Check and confirm</h2>
              <div className="grid gap-3 rounded-card border border-border p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                <div>
                  <p className="text-sm text-muted">From display</p>
                  <p className="font-semibold">{location ? locationLabel(location) : ""}</p>
                  <p className="text-sm tabular-nums">
                    {qtyText(tile.qty, tile)} → {qtyText(tile.qty - reviewing, tile)}
                  </p>
                </div>
                <ArrowRight className="hidden size-5 text-muted sm:block" aria-hidden />
                <div>
                  <p className="text-sm text-muted">To godown</p>
                  <p className="font-semibold">{godownName}</p>
                  <p className="text-sm tabular-nums">+ {qtyText(reviewing, tile)}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="lg" loading={returning.isPending} onClick={() => void confirm()}>
                  Confirm return
                </Button>
                <Button variant="outline" size="lg" disabled={returning.isPending} onClick={() => setReviewing(null)}>
                  Back
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
