"use client";

import { X } from "lucide-react";
import { useState } from "react";
import { qtyText, readDisplayQty } from "@/frontend/components/display/display-shared";
import { BoxQtyInput, EMPTY_BOX_QTY, readBoxQty, type BoxQty } from "@/frontend/components/products/box-qty-input";
import { ProductFinder } from "@/frontend/components/products/product-finder";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { PhotoPicker } from "@/frontend/components/ui/photo-picker";
import { Select } from "@/frontend/components/ui/select";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useCreateDamageReport } from "@/frontend/queries/damage";
import { useProductStock, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { effectiveBoxSize } from "@/shared/boxes";
import { UNIT_LABEL } from "@/shared/catalog";
import { MAX_DAMAGE_PHOTOS } from "@/shared/slips";

/**
 * Report damaged stock: tile, godown, how much (boxes + loose pieces), what
 * happened, and photos. Staff reports wait for an admin; an admin can
 * approve at once. Stock changes only when approved.
 */
export function DamageReportForm({ area, onDone }: { area: "admin" | "staff"; onDone?: () => void }) {
  const toast = useToast();
  const create = useCreateDamageReport();
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");
  const [tile, setTile] = useState<ProductRow | null>(null);
  const [godownId, setGodownId] = useState("");
  const [boxQty, setBoxQty] = useState<BoxQty>(EMPTY_BOX_QTY);
  const [qtyText_, setQtyText] = useState("");
  const [reason, setReason] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [approve, setApprove] = useState(area === "admin");
  const [error, setError] = useState<string | null>(null);
  const stock = useProductStock(tile?.id ?? null);

  const onlyGodown = godowns.length === 1 ? godowns[0]!.id : "";
  const chosenGodown = godownId || onlyGodown;
  const here = stock.data?.find((s) => s.godownId === chosenGodown);
  const good = here ? here.qty - here.displayQty : 0;
  const size = tile ? effectiveBoxSize(tile, tile.sizeLabel) : null;
  const boxed = tile?.unit === "piece" && tile.piecesPerBox;

  function reset() {
    setTile(null);
    setBoxQty(EMPTY_BOX_QTY);
    setQtyText("");
    setReason("");
    setFiles([]);
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!tile) return setError("Choose the tile.");
    if (!chosenGodown) return setError("Choose the godown.");
    const qty = boxed ? readBoxQty(boxQty, tile.piecesPerBox!, false) : readDisplayQty(qtyText_, tile.unit, Number.POSITIVE_INFINITY);
    if (typeof qty === "string") return setError(qty);
    if (stock.data && qty > good) return setError(`${tile.tileCode} has only ${qtyText(good, tile)} of good stock in this godown.`);
    if (reason.trim().length < 3) return setError("Say what is damaged, e.g. “Broken corners after unloading”.");
    try {
      const res = await create.mutateAsync({ productId: tile.id, godownId: chosenGodown, qty, reason: reason.trim(), files, approve: area === "admin" && approve });
      toast.success(
        res.status === "approved"
          ? `${res.report_no}: ${qtyText(qty, tile)} of ${tile.tileCode} marked damaged.`
          : `${res.report_no} sent to the admin. Stock changes when it is approved.`,
      );
      reset();
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the report.");
    }
  }

  return (
    <form onSubmit={send} className="flex max-w-3xl flex-col gap-5" noValidate>
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">1. Which tile is damaged?</h2>
        {tile ? (
          <div className="flex flex-wrap items-center gap-3">
            <ProductThumb src={productImageUrl(tile.imagePath)} alt="" className="size-16" zoomSrc={productImageUrl(tile.imagePath, "full")} zoomCaption={tile.tileCode} />
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold">{tile.tileCode}</p>
              <p className="text-sm text-muted">
                {tile.companyName} · {tile.sizeLabel}
              </p>
            </div>
            <Button variant="outline" onClick={() => setTile(null)}>
              <X className="size-4" aria-hidden /> Choose another tile
            </Button>
          </div>
        ) : (
          <ProductFinder onPick={setTile} />
        )}
      </Card>

      {tile && (
        <Card className="flex flex-col gap-4 p-4">
          <h2 className="text-lg font-semibold">2. Where and how much</h2>
          <Field id="dm-godown" label="Godown" hint={chosenGodown && stock.data ? `Good stock here: ${qtyText(good, tile)}` : undefined}>
            <Select id="dm-godown" className="h-12 text-base" value={chosenGodown} onChange={(e) => setGodownId(e.target.value)}>
              <option value="">Choose…</option>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
          {boxed && size ? (
            <BoxQtyInput id="dm-qty" label="Damaged quantity" value={boxQty} onChange={setBoxQty} size={{ ...size, piecesPerBox: tile.piecesPerBox! }} />
          ) : (
            <Field id="dm-qty" label={tile.unit === "piece" ? "Damaged pieces" : `Damaged quantity (${UNIT_LABEL.sqft})`}>
              <Input id="dm-qty" className="h-12 text-base" inputMode="decimal" autoComplete="off" value={qtyText_} onChange={(e) => setQtyText(e.target.value)} />
            </Field>
          )}
          <Field id="dm-reason" label="What happened?">
            <Textarea id="dm-reason" className="text-base" maxLength={500} placeholder="e.g. 2 boxes fell while unloading, corners broken" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Card>
      )}

      {tile && (
        <Card className="flex flex-col gap-3 p-4">
          <h2 className="text-lg font-semibold">3. Photos of the damage (optional)</h2>
          <PhotoPicker files={files} onChange={setFiles} max={MAX_DAMAGE_PHOTOS} onError={setError} idPrefix="dm" />
        </Card>
      )}

      {error && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {error}
        </p>
      )}
      {tile && (
        <div className="flex flex-col gap-3">
          {area === "admin" && (
            <label className="flex items-center gap-3 text-base">
              <input type="checkbox" className="size-5 accent-primary" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
              Approve now (move it out of good stock straight away)
            </label>
          )}
          <Button type="submit" size="lg" className="self-start" loading={create.isPending}>
            {area === "admin" && approve ? "Report and mark damaged" : "Send damage report"}
          </Button>
        </div>
      )}
    </form>
  );
}
