"use client";

import { Hammer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { qtyText, readDisplayQty } from "@/frontend/components/display/display-shared";
import { BoxQtyInput, EMPTY_BOX_QTY, readBoxQty, type BoxQty } from "@/frontend/components/products/box-qty-input";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useDamagedStock, useDamageResolutions, useDeleteDamageResolution, useResolveDamage, type DamageResolution, type DamagedStockRow } from "@/frontend/queries/damage";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { sqftPerPieceFromSize } from "@/shared/boxes";
import { DATA_RETENTION_DAYS, formatNumber } from "@/shared/catalog";
import { quantityLabel } from "@/shared/units";

/** Admin: damaged stock in each godown, and what was done with it (last 5 days). */
export function DamagedStockPage() {
  const toast = useToast();
  const godowns = useMasterList("godowns").data ?? [];
  const [godownId, setGodownId] = useState("");
  const [deletingRes, setDeletingRes] = useState<DamageResolution | null>(null);
  const rows = useDamagedStock(godownId);
  const history = useDamageResolutions(godownId);
  const delRes = useDeleteDamageResolution();

  const groups = new Map<string, DamagedStockRow[]>();
  for (const r of rows.data ?? []) groups.set(r.godownName, [...(groups.get(r.godownName) ?? []), r]);

  return (
    <div className="flex flex-col gap-5">
      <div className="max-w-sm">
        <Field id="ds-godown" label="Godown">
          <Select id="ds-godown" className="h-12 text-base" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
            <option value="">All godowns</option>
            {godowns.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {rows.isPending ? (
        <Skeleton className="h-40" />
      ) : rows.isError ? (
        <p role="alert" className="text-danger">
          {rows.error.message}
        </p>
      ) : groups.size === 0 ? (
        <Card className="p-6 text-muted">No damaged stock {godownId ? "in this godown" : "in any godown"}.</Card>
      ) : (
        [...groups.entries()].map(([name, list]) => {
          const sum = (u: string) => list.filter((r) => r.unit === u).reduce((t, r) => t + r.damagedQty, 0);
          const pieces = sum("piece");
          const boxes = sum("box");
          const bags = sum("bag");
          return (
            <Card key={name}>
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle>{name}</CardTitle>
                <span className="text-sm font-medium text-danger">
                  {list.length} tile{list.length === 1 ? "" : "s"} damaged
                  {pieces ? ` · ${formatNumber(pieces)} pcs` : ""}
                  {boxes ? ` · ${formatNumber(boxes)} ${boxes === 1 ? "box" : "boxes"}` : ""}
                  {bags ? ` · ${formatNumber(bags)} ${bags === 1 ? "bag" : "bags"}` : ""}
                </span>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col divide-y divide-border">
                  {list.map((r) => (
                    <li key={`${r.productId}-${r.godownId}`}>
                      <DamagedRow row={r} />
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          );
        })
      )}

      <Card>
        <CardHeader>
          <CardTitle>Written off and repaired (last {DATA_RETENTION_DAYS} days)</CardTitle>
        </CardHeader>
        <CardContent>
          {history.isPending ? (
            <Skeleton className="h-20" />
          ) : history.isError ? (
            <p className="text-danger">{history.error.message}</p>
          ) : history.data.length === 0 ? (
            <p className="text-muted">Nothing in the last {DATA_RETENTION_DAYS} days.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {history.data.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{h.txnNo}</span> <Badge tone={h.kind === "repaired" ? "success" : "danger"}>{h.kind === "repaired" ? "Repaired" : "Written off"}</Badge>
                    <span className="block text-sm text-muted">
                      {h.tileCode} · {h.godownName} · {fmtDateTime(h.createdAt)}
                      {h.createdByName ? ` by ${h.createdByName}` : ""}
                      {h.note ? ` — ${h.note}` : ""}
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold tabular-nums">{qtyText(h.qty, h)}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-danger"
                      aria-label={`Delete ${h.txnNo} permanently`}
                      title="Delete permanently"
                      onClick={() => setDeletingRes(h)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={deletingRes !== null}
        onClose={() => setDeletingRes(null)}
        dismissible={!delRes.isPending}
        title={deletingRes ? `Delete ${deletingRes.txnNo} permanently?` : ""}
        description="This permanently removes this damage resolution entry from the database."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeletingRes(null)} disabled={delRes.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={delRes.isPending}
              onClick={async () => {
                if (!deletingRes) return;
                try {
                  await delRes.mutateAsync(deletingRes.id);
                  toast.success(`${deletingRes.txnNo} deleted from database.`);
                  setDeletingRes(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not delete entry.");
                }
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      />
    </div>
  );
}

function DamagedRow({ row: r }: { row: DamagedStockRow }) {
  const toast = useToast();
  const resolve = useResolveDamage();
  const [kind, setKind] = useState<"write_off" | "repaired" | null>(null);
  const [boxQty, setBoxQty] = useState<BoxQty>(EMPTY_BOX_QTY);
  const [qtyText_, setQtyText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const boxed = r.unit === "piece" && r.piecesPerBox;

  function open(k: "write_off" | "repaired") {
    setKind(kind === k ? null : k);
    setError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!kind) return;
    setError(null);
    const qty = boxed ? readBoxQty(boxQty, r.piecesPerBox!, false) : readDisplayQty(qtyText_, r.unit, r.damagedQty);
    if (typeof qty === "string") return setError(qty);
    if (qty > r.damagedQty) return setError(`Only ${qtyText(r.damagedQty, r)} is damaged here.`);
    try {
      const res = await resolve.mutateAsync({ productId: r.productId, godownId: r.godownId, qty, kind, note: note.trim() });
      toast.success(`${res.txn_no}: ${qtyText(qty, r)} of ${r.tileCode} ${kind === "repaired" ? "back in good stock" : "written off"}.`);
      setKind(null);
      setBoxQty(EMPTY_BOX_QTY);
      setQtyText("");
      setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    }
  }

  return (
    <div className="flex flex-col gap-3 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <ProductThumb src={productImageUrl(r.imagePath)} alt="" className="size-12" zoomSrc={productImageUrl(r.imagePath, "full")} zoomCaption={r.tileCode} />
        <div className="min-w-0 flex-1">
          <Link href={`/admin/products/${r.productId}`} className="font-semibold hover:text-primary hover:underline">
            {r.tileCode}
          </Link>
          <p className="text-sm text-muted">
            {r.companyName} · {r.sizeLabel} · good stock here {qtyText(r.goodQty, r)}
          </p>
        </div>
        <span className="text-right font-semibold text-danger tabular-nums">{qtyText(r.damagedQty, r)} damaged</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant={kind === "repaired" ? "primary" : "outline"} aria-pressed={kind === "repaired"} onClick={() => open("repaired")}>
          <Hammer className="size-4" aria-hidden /> Repaired / usable
        </Button>
        <Button variant={kind === "write_off" ? "danger" : "outline"} className={kind === "write_off" ? undefined : "text-danger"} aria-pressed={kind === "write_off"} onClick={() => open("write_off")}>
          <Trash2 className="size-4" aria-hidden /> Write off
        </Button>
      </div>
      {kind && (
        <form onSubmit={save} className="flex flex-col gap-3 rounded-card border border-border bg-surface-muted/40 p-3" noValidate>
          <p className="text-sm text-muted">
            {kind === "repaired" ? "This goes back into good stock in this godown." : "This is thrown away: it leaves the damaged count for good."}
          </p>
          {boxed ? (
            <BoxQtyInput
              id={`ds-${r.productId}-${r.godownId}`}
              label="How much"
              value={boxQty}
              onChange={setBoxQty}
              size={{ piecesPerBox: r.piecesPerBox!, sqftPerBox: null, sqftPerPiece: sqftPerPieceFromSize(r.sizeLabel) }}
            />
          ) : (
            <Field id={`ds-q-${r.productId}-${r.godownId}`} label={quantityLabel(r.unit)} hint={`Damaged here: ${qtyText(r.damagedQty, r)}`}>
              <Input id={`ds-q-${r.productId}-${r.godownId}`} className="h-12 text-base" inputMode="decimal" value={qtyText_} onChange={(e) => setQtyText(e.target.value)} />
            </Field>
          )}
          <Field id={`ds-n-${r.productId}-${r.godownId}`} label="Note (optional)">
            <Input id={`ds-n-${r.productId}-${r.godownId}`} className="h-12 text-base" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {error && (
            <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" variant={kind === "write_off" ? "danger" : "primary"} className="self-start" loading={resolve.isPending}>
            {kind === "repaired" ? "Put back in good stock" : "Write off"}
          </Button>
        </form>
      )}
    </div>
  );
}
