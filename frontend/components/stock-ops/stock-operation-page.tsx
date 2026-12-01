"use client";

import { ArrowLeftRight, ArrowRightLeft, CircleAlert, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { ProductSearchList } from "@/frontend/components/products/product-search-list";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { cn } from "@/frontend/lib/cn";
import { useCreateAdjustment, useCreateTransfer, useRecentOps } from "@/frontend/queries/ledger";
import { useMasterList } from "@/frontend/queries/master-data";
import { useProductBalances, useProductBatches } from "@/frontend/queries/stock";
import { ConversionError, convertEntry, describeEquivalents, formatQuantity } from "@/shared/conversion";
import type { MasterRecord } from "@/shared/master-data";
import { enabledUnits, type Product } from "@/shared/products";
import { UNIT_LABEL, type Unit } from "@/shared/units";

type Mode = "transfer" | "adjustment";

/** Admin page for godown transfers or stock adjustments, with recent history. */
export function StockOperationPage({ mode }: { mode: Mode }) {
  const [product, setProduct] = useState<Product | null>(null);
  const Icon = mode === "transfer" ? ArrowLeftRight : SlidersHorizontal;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
          <Icon className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{mode === "transfer" ? "Godown transfers" : "Stock adjustments"}</h1>
          <p className="text-sm text-muted">
            {mode === "transfer"
              ? "Move stock between godowns. The total doesn't change; both sides are recorded in the ledger."
              : "Correct a balance after a count, breakage or other difference. A reason is required and recorded."}
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{product ? "Details" : "Choose a product"}</CardTitle>
          </CardHeader>
          <CardContent>
            {product ? (
              <OperationForm key={product.id} mode={mode} product={product} onBack={() => setProduct(null)} />
            ) : (
              <ProductSearchList onSelect={setProduct} autoFocus={false} />
            )}
          </CardContent>
        </Card>
        <RecentOps mode={mode} />
      </div>
    </div>
  );
}

function OperationForm({ mode, product, onBack }: { mode: Mode; product: Product; onBack: () => void }) {
  const toast = useToast();
  const online = useOnlineStatus();
  const godowns = useMasterList("godowns");
  const balances = useProductBalances(product.id);
  const batches = useProductBatches(product.id);
  const transfer = useCreateTransfer();
  const adjust = useCreateAdjustment();

  const [fromGodown, setFromGodown] = useState("");
  const [toGodown, setToGodown] = useState("");
  const [batchId, setBatchId] = useState("");
  const [direction, setDirection] = useState<"increase" | "decrease">("decrease");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState<Unit>(product.units.primary);
  const [note, setNote] = useState("");

  const active = (godowns.data ?? []).filter((g) => g.status === "active") as MasterRecord<"godowns">[];
  const stockAt = (gid: string, bid: string) =>
    (balances.data ?? []).find((b) => b.godownId === gid && (b.batchId ?? "") === bid)?.qtyMilli ?? 0;

  // Batch choices: for a transfer or decrease only lines with stock; for an increase any active batch.
  const batchChoices = useMemo(() => {
    if (!fromGodown) return [];
    if (mode === "adjustment" && direction === "increase") {
      return [{ id: "", label: "No batch" }, ...(batches.data ?? []).filter((b) => b.status === "active").map((b) => ({ id: b.id, label: `Batch ${b.batchCode}` }))];
    }
    return (balances.data ?? [])
      .filter((b) => b.godownId === fromGodown && b.qtyMilli > 0)
      .map((b) => ({ id: b.batchId ?? "", label: `${b.batchCode ? `Batch ${b.batchCode}` : "No batch"} — ${formatQuantity(b.qtyMilli, product.units.primary)}` }));
  }, [fromGodown, mode, direction, batches.data, balances.data, product.units.primary]);

  const conversion = useMemo(() => {
    if (!qty.trim()) return null;
    try {
      return { ok: true as const, milli: convertEntry({ qty, unit }, product.units, product.unitsVersion).primaryMilli };
    } catch (e) {
      return { ok: false as const, message: e instanceof ConversionError ? e.message : "Invalid quantity." };
    }
  }, [qty, unit, product.units, product.unitsVersion]);

  const removing = mode === "transfer" || direction === "decrease";
  const available = fromGodown ? stockAt(fromGodown, batchId) : 0;
  const tooMuch = removing && conversion?.ok && conversion.milli > available;
  const ready =
    fromGodown &&
    conversion?.ok &&
    !tooMuch &&
    (mode === "transfer" ? toGodown && toGodown !== fromGodown : note.trim().length >= 3);
  const pending = transfer.isPending || adjust.isPending;

  async function submit() {
    try {
      if (mode === "transfer") {
        await transfer.mutateAsync({ productId: product.id, fromGodownId: fromGodown, toGodownId: toGodown, batchId: batchId || null, qty, unit, remarks: note });
        toast.success("Transfer recorded.");
      } else {
        await adjust.mutateAsync({ productId: product.id, godownId: fromGodown, batchId: batchId || null, direction, qty, unit, reason: note });
        toast.success("Adjustment recorded.");
      }
      setQty("");
      setNote("");
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not record the change.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <ProductThumb src={product.primaryThumbUrl} alt="" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{product.name}</p>
          <p className="truncate text-xs text-muted">
            <span className="font-mono">{product.tileCode}</span> · {product.companyName}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onBack}>
          Change
        </Button>
      </div>

      {mode === "adjustment" && (
        <div role="radiogroup" aria-label="Direction" className="grid grid-cols-2 gap-2">
          {(["decrease", "increase"] as const).map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={direction === d}
              onClick={() => {
                setDirection(d);
                setBatchId("");
              }}
              className={cn(
                "rounded-control border px-3 py-2 text-sm font-medium capitalize",
                direction === d ? "border-primary bg-info-soft text-primary" : "border-border hover:bg-surface-muted",
              )}
            >
              {d === "decrease" ? "Reduce stock" : "Increase stock"}
            </button>
          ))}
        </div>
      )}

      {balances.isPending ? (
        <Skeleton className="h-10" />
      ) : (
        <Field id="op-from" label={mode === "transfer" ? "From godown" : "Godown"}>
          <Select
            id="op-from"
            value={fromGodown}
            onChange={(e) => {
              setFromGodown(e.target.value);
              setBatchId("");
            }}
          >
            <option value="">Select…</option>
            {(removing ? (godowns.data ?? []) : active).map((g) => (
              <option key={g.id} value={g.id}>
                {(g as MasterRecord<"godowns">).name} — {formatQuantity(product.stockByGodown?.[g.id] ?? 0, product.units.primary)}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {fromGodown && (
        <Field id="op-batch" label="Batch">
          <Select id="op-batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
            {batchChoices.length === 0 && <option value="">No stock here</option>}
            {batchChoices.map((b) => (
              <option key={b.id || "none"} value={b.id}>
                {b.label}
              </option>
            ))}
          </Select>
        </Field>
      )}

      {mode === "transfer" && (
        <Field id="op-to" label="To godown">
          <Select id="op-to" value={toGodown} onChange={(e) => setToGodown(e.target.value)}>
            <option value="">Select…</option>
            {active
              .filter((g) => g.id !== fromGodown)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </Select>
        </Field>
      )}

      <div className="grid grid-cols-[1fr_auto] gap-3">
        <Field id="op-qty" label="Quantity">
          <Input id="op-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" />
        </Field>
        <Field id="op-unit" label="Unit">
          <Select id="op-unit" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className="min-w-28">
            {enabledUnits(product.units).map((u) => (
              <option key={u} value={u}>
                {UNIT_LABEL[u].many}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {conversion && (
        <div className={cn("flex items-start gap-2 rounded-control px-3 py-2 text-sm", conversion.ok && !tooMuch ? "bg-surface-muted" : "bg-danger-soft text-danger")} aria-live="polite">
          {conversion.ok && !tooMuch ? <ArrowRightLeft className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> : <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>
            {!conversion.ok
              ? conversion.message
              : tooMuch
                ? `Only ${formatQuantity(available, product.units.primary)} available here.`
                : describeEquivalents(conversion.milli, product.units)}
          </span>
        </div>
      )}

      <Field id="op-note" label={mode === "transfer" ? "Remarks (optional)" : "Reason (required)"}>
        <Textarea id="op-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </Field>

      <Button onClick={submit} loading={pending} disabled={!online || !ready}>
        {mode === "transfer" ? "Transfer stock" : "Record adjustment"}
      </Button>
      {!online && <p className="text-xs text-danger">Offline — stock changes are disabled.</p>}
    </div>
  );
}

function RecentOps({ mode }: { mode: Mode }) {
  const recent = useRecentOps(mode === "transfer" ? "transfers" : "adjustments");
  const godowns = useMasterList("godowns");
  const names = new Map((godowns.data ?? []).map((g) => [g.id, (g as MasterRecord<"godowns">).name]));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent</CardTitle>
      </CardHeader>
      <CardContent>
        {recent.isPending ? (
          <Skeleton className="h-32" />
        ) : (recent.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {recent.data!.map((r) => {
              const entered = r.entered as { qty: string; unit: Unit };
              return (
                <li key={r.id} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {entered.qty} {UNIT_LABEL[entered.unit].many}
                    </span>
                    {mode === "adjustment" && <Badge tone={r.direction === "increase" ? "success" : "danger"}>{String(r.direction)}</Badge>}
                  </div>
                  <p className="text-xs text-muted">
                    {mode === "transfer"
                      ? `${names.get(String(r.fromGodownId)) ?? "?"} → ${names.get(String(r.toGodownId)) ?? "?"}`
                      : `${names.get(String(r.godownId)) ?? "?"} · ${String(r.reason ?? "")}`}{" "}
                    · {String(r.performedByName)} · {r.createdAt ? new Date(r.createdAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
