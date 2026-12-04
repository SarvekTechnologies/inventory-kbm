"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, MonitorUp, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ChoiceButtons } from "@/frontend/components/inventory-add/choice-buttons";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { UnitConversionCard } from "@/frontend/components/products/unit-conversion";
import { ACTION_LABEL, showQty, StockActionForm, type StockAction } from "@/frontend/components/products/stock-actions";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { cn } from "@/frontend/lib/cn";
import { locationLabel, useProductDisplay } from "@/frontend/queries/display";
import { inventoryKeys, useProduct, useProductStock, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl, uploadProductPhoto } from "@/frontend/queries/product-photos";
import { MOVEMENT_LABEL, useDeleteProduct, useProductMovements, useUpdateProduct } from "@/frontend/queries/stock";
import { describeBoxSize, effectiveBoxSize, sqftForPieces } from "@/shared/boxes";
import { formatNumber, formatQty, UNIT_LABEL, type StockUnit } from "@/shared/catalog";
import { parseQuantity } from "@/shared/inventory-upload";

/** Admin: one product — details, photo, stock per godown, stock actions, history. */
export function ProductPage({ id }: { id: string }) {
  const product = useProduct(id);
  if (product.isPending) return <Skeleton className="h-96" />;
  if (product.isError) return <p role="alert" className="text-danger">{product.error.message}</p>;
  if (!product.data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p>This product was not found. It may have been deleted.</p>
        <Link href="/admin/inventory" className="font-medium text-primary underline">
          Back to inventory
        </Link>
      </div>
    );
  }
  return <ProductView product={product.data} />;
}

function ProductView({ product: p }: { product: ProductRow }) {
  const stock = useProductStock(p.id);
  const [action, setAction] = useState<StockAction | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <Link href={`/admin/inventory?company=${p.companyId}`} className="inline-flex h-12 items-center gap-2 rounded-control border border-border px-4 font-medium hover:bg-surface-muted">
          <ArrowLeft className="size-5" aria-hidden /> {p.companyName}
        </Link>
        <h1 className="text-2xl font-semibold">{p.tileCode}</h1>
        {!p.active && <Badge>No longer sold</Badge>}
        {p.isLowStock && <Badge tone="warning">Low stock</Badge>}
      </header>

      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Stock</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[
                ["In godowns", p.totalQty],
                ["On display", p.displayTotal],
                ["Total stock", p.totalQty + p.displayTotal],
              ].map(([label, qty]) => (
                <div key={label} className="rounded-control bg-surface-muted px-2 py-2">
                  <dt className="text-xs text-muted">{label}</dt>
                  <dd className="font-semibold tabular-nums">{showQty(qty as number, p)}</dd>
                </div>
              ))}
            </dl>
            <div>
              <p className="text-sm text-muted">Available in godowns (for slips)</p>
              <p className="text-3xl font-semibold tabular-nums">{showQty(p.totalQty, p)}</p>
              {p.unit === "piece" && (
                <p className="text-muted">
                  {p.piecesPerBox ? `${formatQty(p.totalQty, "piece")}` : ""}
                  {(() => {
                    const sq = sqftForPieces(p.totalQty, effectiveBoxSize(p, p.sizeLabel));
                    return sq !== null ? `${p.piecesPerBox ? " · " : ""}${formatQty(sq, "sqft")}` : "";
                  })()}
                </p>
              )}
              <p className="text-sm text-muted">{describeBoxSize(p.piecesPerBox, effectiveBoxSize(p, p.sizeLabel).sqftPerBox) ?? "No box conversion yet (see Unit conversion)."}</p>
            </div>
            {stock.isPending ? (
              <Skeleton className="h-16" />
            ) : stock.isError ? (
              <p className="text-danger">{stock.error.message}</p>
            ) : (stock.data ?? []).filter((s) => s.qty !== 0).length === 0 ? (
              <p className="text-muted">No stock in any godown yet.</p>
            ) : (
              <ul className="divide-y divide-border rounded-control border border-border">
                {stock.data!
                  .filter((s) => s.qty !== 0)
                  .map((s) => (
                    <li key={s.godownId} className="flex flex-wrap justify-between gap-x-3 px-3 py-2.5">
                      <span>{s.godownName}</span>
                      <span className="font-semibold tabular-nums">{showQty(s.qty, p)}</span>
                      {s.displayQty > 0 && (
                        <span className="w-full text-sm text-muted">
                          {showQty(s.displayQty, p)} on display · {showQty(s.qty - s.displayQty, p)} free for slips
                        </span>
                      )}
                    </li>
                  ))}
              </ul>
            )}
            <DisplayPlaces product={p} />
            <div className="flex flex-wrap gap-2" role="group" aria-label="Stock actions">
              {(Object.keys(ACTION_LABEL) as StockAction[]).map((a) => (
                <Button key={a} size="lg" variant={action === a ? "primary" : "outline"} aria-pressed={action === a} onClick={() => setAction(action === a ? null : a)}>
                  {ACTION_LABEL[a]}
                </Button>
              ))}
            </div>
            {action && (
              <div className="rounded-card border border-primary/40 bg-info-soft/40 p-4">
                <StockActionForm key={action} product={p} stock={stock.data ?? []} action={action} onDone={() => setAction(null)} />
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-5">
          <UnitConversionCard key={`${p.piecesPerBox}-${p.sqftPerBox}`} product={p} />
          <DetailsCard product={p} />
        </div>
      </div>

      <History productId={p.id} />
      <DangerZone product={p} />
    </div>
  );
}

function DetailsCard({ product: p }: { product: ProductRow }) {
  const toast = useToast();
  const companies = useMasterList("companies").data ?? [];
  const sizes = useMasterList("sizes").data ?? [];
  const categories = useMasterList("categories").data ?? [];
  const update = useUpdateProduct();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const [tileCode, setTileCode] = useState(p.tileCode);
  const [companyId, setCompanyId] = useState(p.companyId);
  const [sizeId, setSizeId] = useState(p.sizeId);
  const [categoryId, setCategoryId] = useState(p.categoryId ?? "");
  const [unit, setUnit] = useState<StockUnit>(p.unit);
  const [spp, setSpp] = useState(p.sqftPerPiece === null ? "" : String(p.sqftPerPiece));
  const [threshold, setThreshold] = useState(String(p.lowStockThreshold));
  const [active, setActive] = useState(p.active);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!tileCode.trim()) return setError("Enter the tile code.");
    const low = parseQuantity(threshold);
    if (low === null || Number.isNaN(low) || low < 0) return setError("Low-stock alert must be 0 or more.");
    const sppNum = spp.trim() ? parseQuantity(spp) : null;
    if (sppNum !== null && (Number.isNaN(sppNum) || sppNum <= 0)) return setError("Sq. Ft. per piece must be more than 0.");

    try {
      await update.mutateAsync({
        id: p.id,
        patch: {
          tile_code: tileCode.trim(),
          company_id: companyId,
          size_id: sizeId,
          category_id: categoryId || null,
          stock_unit: unit,
          // With a box conversion, the per-piece area follows it (see Unit conversion).
          ...(p.piecesPerBox ? {} : { sqft_per_piece: unit === "sqft" ? sppNum : p.sqftPerPiece }),
          low_stock_threshold: low,
          active,
        },
      });
      toast.success("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    }
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      await uploadProductPhoto(p.id, file);
      void qc.invalidateQueries({ queryKey: inventoryKeys.all });
      toast.success("Photo saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not upload the photo.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="mb-4 flex items-center gap-4">
          <ProductThumb src={productImageUrl(p.imagePath, "full")} alt={`Photo of ${p.tileCode}`} className="size-28" />
          <div className="flex flex-col gap-2">
            <input ref={fileRef} type="file" accept="image/*" className="sr-only" id="photo" onChange={(e) => void onPhoto(e.target.files?.[0])} />
            <Button variant="outline" size="lg" loading={uploading} onClick={() => fileRef.current?.click()}>
              <Camera className="size-5" aria-hidden /> {p.imagePath ? "Change photo" : "Add photo"}
            </Button>
          </div>
        </div>

        <form onSubmit={save} className="flex flex-col gap-4" noValidate>
          <Field id="pd-code" label="Tile code">
            <Input id="pd-code" className="h-12 text-base" value={tileCode} onChange={(e) => setTileCode(e.target.value)} maxLength={60} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="pd-company" label="Company">
              <Select id="pd-company" className="h-12 text-base" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="pd-size" label="Size">
              <Select id="pd-size" className="h-12 text-base" value={sizeId} onChange={(e) => setSizeId(e.target.value)}>
                {sizes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="pd-category" label="Category (optional)">
              <Select id="pd-category" className="h-12 text-base" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">None</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="pd-low" label={`Low-stock alert (${UNIT_LABEL[unit]})`}>
              <Input id="pd-low" className="h-12 text-base" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
            </Field>
          </div>
          <ChoiceButtons<StockUnit>
            label="Stock is counted in"
            name="pd-unit"
            value={unit}
            onChange={setUnit}
            options={[
              { value: "piece", label: UNIT_LABEL.piece },
              { value: "sqft", label: UNIT_LABEL.sqft },
            ]}
          />
          {unit !== p.unit && p.totalQty !== 0 && <p className="text-sm text-warning">The unit can only be changed while the stock is 0.</p>}
          {unit === "sqft" && !p.piecesPerBox && (
            <Field id="pd-spp" label="Sq. Ft. per piece (optional)" hint="Lets slips use pieces for this tile.">
              <Input id="pd-spp" className="h-12 text-base" inputMode="decimal" value={spp} onChange={(e) => setSpp(e.target.value)} />
            </Field>
          )}
          <label className="flex items-center gap-3 text-base">
            <input type="checkbox" className="size-5" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Still sold (uncheck to hide it from staff)
          </label>
          {error && (
            <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" loading={update.isPending} className="self-start">
            Save details
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function History({ productId }: { productId: string }) {
  const [limit, setLimit] = useState(10);
  const moves = useProductMovements(productId, limit);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent stock changes</CardTitle>
      </CardHeader>
      <CardContent>
        {moves.isPending ? (
          <Skeleton className="h-24" />
        ) : moves.isError ? (
          <p className="text-danger">{moves.error.message}</p>
        ) : moves.data.length === 0 ? (
          <p className="text-muted">No stock changes yet.</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {moves.data.map((m) => (
                <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {MOVEMENT_LABEL[m.kind]} · {m.godownName}
                    </p>
                    <p className="text-sm text-muted">
                      {new Date(m.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                      {m.byName ? ` · ${m.byName}` : ""}
                      {m.note ? ` · ${m.note}` : ""}
                    </p>
                  </div>
                  <span className={cn("font-semibold tabular-nums", m.qtyChange < 0 ? "text-danger" : "text-success")}>
                    {m.qtyChange > 0 ? "+" : ""}
                    {formatNumber(m.qtyChange)} → {formatNumber(m.qtyAfter)}
                  </span>
                </li>
              ))}
            </ul>
            {moves.data.length === limit && (
              <Button variant="ghost" className="mt-2" onClick={() => setLimit(limit + 20)}>
                Show more
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DangerZone({ product: p }: { product: ProductRow }) {
  const router = useRouter();
  const toast = useToast();
  const del = useDeleteProduct();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex justify-end">
      <Button variant="ghost" className="text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-4" aria-hidden /> Delete this tile
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        dismissible={!del.isPending}
        title={`Delete ${p.tileCode}?`}
        description="Only tiles that never had stock or slips can be deleted. This can't be undone."
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={del.isPending}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={async () => {
                try {
                  await del.mutateAsync(p.id);
                  toast.success(`${p.tileCode} deleted.`);
                  router.replace(`/admin/inventory?company=${p.companyId}`);
                } catch (err) {
                  setOpen(false);
                  toast.error(err instanceof Error ? err.message : "Could not delete.");
                }
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  );
}

/** Where this tile is on display, with links to move pieces there and back. */
function DisplayPlaces({ product: p }: { product: ProductRow }) {
  const places = useProductDisplay(p.id);
  const rows = places.data ?? [];
  return (
    <div className="flex flex-col gap-2">
      {rows.length > 0 && (
        <ul className="divide-y divide-border rounded-control border border-border" aria-label="On display">
          {rows.map((r) => (
            <li key={`${r.locationId}-${r.sourceGodownId}`} className="flex flex-wrap justify-between gap-x-3 px-3 py-2.5">
              <span>
                <MonitorUp className="mr-1 inline size-4 text-primary" aria-hidden />
                {locationLabel(r.location)}
                <span className="block text-xs text-muted">from {r.sourceGodown}</span>
              </span>
              <span className="font-semibold tabular-nums">{showQty(r.qty, p)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        <Link href="/admin/display/transfer" className="font-medium text-primary underline">
          Transfer to display
        </Link>
        {rows.length > 0 && (
          <Link href="/admin/display/return" className="font-medium text-primary underline">
            Return from display
          </Link>
        )}
      </div>
    </div>
  );
}
