"use client";

import { ArrowLeft, ArrowRightLeft, CircleAlert, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { ProductSearchList } from "@/frontend/components/products/product-search-list";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { cn } from "@/frontend/lib/cn";
import { useMasterList } from "@/frontend/queries/master-data";
import { useProductBalances } from "@/frontend/queries/stock";
import { ConversionError, convertEntry, describeEquivalents, formatQuantity } from "@/shared/conversion";
import type { MasterRecord } from "@/shared/master-data";
import { enabledUnits, type Product } from "@/shared/products";
import type { SlipLineInput } from "@/shared/slips";
import { UNIT_LABEL, type Unit } from "@/shared/units";

/** Draft line shown in the editor: input + display data. */
export interface DraftLine extends SlipLineInput {
  key: string;
  productName: string;
  tileCode: string;
  godownName: string;
  batchCode: string | null;
  summary: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onAdd: (line: DraftLine) => void;
}

/** Step 1: search & pick a product. Step 2: godown, batch, quantity. */
export function ProductPicker({ open, onClose, onAdd }: Props) {
  const [product, setProduct] = useState<Product | null>(null);

  function close() {
    setProduct(null);
    onClose();
  }

  return (
    <Dialog open={open} onClose={close} title={product ? "Quantity & location" : "Add product"} className="sm:max-w-lg">
      {product ? (
        <LineForm
          product={product}
          onBack={() => setProduct(null)}
          onAdd={(line) => {
            onAdd(line);
            close();
          }}
        />
      ) : (
        <ProductSearchList onSelect={setProduct} />
      )}
    </Dialog>
  );
}
function LineForm({ product, onBack, onAdd }: { product: Product; onBack: () => void; onAdd: (l: DraftLine) => void }) {
  const godowns = useMasterList("godowns");
  const balances = useProductBalances(product.id);
  const [godownId, setGodownId] = useState("");
  const [batchKey, setBatchKey] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState<Unit>(product.units.primary);
  const [touched, setTouched] = useState(false);

  // Godowns with stock first (with quantities), then the rest.
  const godownOptions = useMemo(() => {
    const active = (godowns.data ?? []).filter((g) => g.status === "active") as MasterRecord<"godowns">[];
    const stock = product.stockByGodown ?? {};
    return active
      .map((g) => ({ id: g.id, name: g.name, qty: stock[g.id] ?? 0 }))
      .sort((a, b) => Number(b.qty > 0) - Number(a.qty > 0) || a.name.localeCompare(b.name));
  }, [godowns.data, product.stockByGodown]);

  const batchOptions = useMemo(
    () => (balances.data ?? []).filter((b) => b.godownId === godownId && b.qtyMilli > 0),
    [balances.data, godownId],
  );
  const selectedBalance = batchOptions.find((b) => (b.batchId ?? "") === batchKey);
  const available = godownId ? (selectedBalance?.qtyMilli ?? 0) : null;

  const conversion = useMemo(() => {
    if (!qty.trim()) return null;
    try {
      return { ok: true as const, value: convertEntry({ qty, unit }, product.units, product.unitsVersion) };
    } catch (e) {
      return { ok: false as const, message: e instanceof ConversionError ? e.message : "Invalid quantity." };
    }
  }, [qty, unit, product.units, product.unitsVersion]);

  const exceeds = conversion?.ok && available !== null && conversion.value.primaryMilli > available;
  const canAdd = godownId && conversion?.ok;

  function add() {
    setTouched(true);
    if (!canAdd || !conversion?.ok) return;
    const godown = godownOptions.find((g) => g.id === godownId)!;
    onAdd({
      key: crypto.randomUUID(),
      productId: product.id,
      godownId,
      batchId: batchKey || null,
      qty: conversion.value.entered.qty,
      unit,
      productName: product.name,
      tileCode: product.tileCode,
      godownName: godown.name,
      batchCode: selectedBalance?.batchCode ?? null,
      summary: unit === product.units.primary ? "" : `= ${formatQuantity(conversion.value.primaryMilli, product.units.primary)}`,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={onBack} className="inline-flex w-fit items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Choose another product
      </button>
      <div className="flex items-center gap-3">
        <ProductThumb src={product.primaryThumbUrl} alt="" />
        <div className="min-w-0">
          <p className="truncate font-medium">{product.name}</p>
          <p className="truncate text-xs text-muted">
            <span className="font-mono">{product.tileCode}</span> · {product.companyName} · {product.sizeLabel}
          </p>
        </div>
      </div>

      <Field id="line-godown" label="Godown" error={touched && !godownId ? "Select a godown" : undefined}>
        <Select
          id="line-godown"
          data-autofocus=""
          value={godownId}
          onChange={(e) => {
            setGodownId(e.target.value);
            setBatchKey("");
          }}
        >
          <option value="">Select…</option>
          {godownOptions.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} — {g.qty > 0 ? formatQuantity(g.qty, product.units.primary) : "no stock"}
            </option>
          ))}
        </Select>
      </Field>

      {godownId && (
        <Field id="line-batch" label="Batch">
          <Select id="line-batch" value={batchKey} onChange={(e) => setBatchKey(e.target.value)}>
            <option value="">No batch{(() => { const b = batchOptions.find((x) => !x.batchId); return b ? ` — ${formatQuantity(b.qtyMilli, product.units.primary)}` : ""; })()}</option>
            {batchOptions
              .filter((b) => b.batchId)
              .map((b) => (
                <option key={b.batchId} value={b.batchId!}>
                  Batch {b.batchCode} — {formatQuantity(b.qtyMilli, product.units.primary)}
                </option>
              ))}
          </Select>
        </Field>
      )}

      <div className="grid grid-cols-[1fr_auto] gap-3">
        <Field id="line-qty" label="Quantity">
          <Input id="line-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" className="text-base sm:text-sm" />
        </Field>
        <Field id="line-unit" label="Unit">
          <Select id="line-unit" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className="min-w-28">
            {enabledUnits(product.units).map((u) => (
              <option key={u} value={u}>
                {UNIT_LABEL[u].many}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {conversion && (
        <div
          aria-live="polite"
          className={cn("flex items-start gap-2 rounded-control px-3 py-2 text-sm", conversion.ok ? "bg-surface-muted" : "bg-danger-soft text-danger")}
        >
          {conversion.ok ? <ArrowRightLeft className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> : <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>{conversion.ok ? describeEquivalents(conversion.value.primaryMilli, product.units) : conversion.message}</span>
        </div>
      )}
      {exceeds && (
        <p className="flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-sm text-warning" role="status">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          More than the {formatQuantity(available!, product.units.primary)} currently available here. You can still submit; the admin checks stock when finalizing.
        </p>
      )}

      <Button onClick={add} disabled={!conversion?.ok}>
        Add to slip
      </Button>
    </div>
  );
}
