"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRightLeft, CircleAlert } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { Button } from "@/frontend/components/ui/button";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { cn } from "@/frontend/lib/cn";
import { useMasterList } from "@/frontend/queries/master-data";
import { useCreateStockReceipt, useProductBatches } from "@/frontend/queries/stock";
import { ConversionError, convertEntry, describeEquivalents } from "@/shared/conversion";
import { enabledUnits, type Product } from "@/shared/products";
import { stockReceiptInput, type StockReceiptInput } from "@/shared/stock";
import { UNIT_LABEL } from "@/shared/units";

const UNBATCHED_VALUE = "";

interface Props {
  product: Product;
  open: boolean;
  onClose: () => void;
  /** Pre-select "Opening stock" when the product has no stock yet. */
  suggestOpening: boolean;
}

export function AddStockDialog({ product, open, onClose, suggestOpening }: Props) {
  const toast = useToast();
  const online = useOnlineStatus();
  const godowns = useMasterList("godowns");
  const batches = useProductBatches(product.id);
  const create = useCreateStockReceipt(product.id);

  const defaults: StockReceiptInput = useMemo(
    () => ({
      productId: product.id,
      godownId: "",
      batchId: null,
      type: suggestOpening ? "OPENING" : "PURCHASE",
      qty: "",
      unit: product.units.primary,
      remarks: "",
    }),
    [product.id, product.units.primary, suggestOpening],
  );

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    setError,
    formState: { errors },
  } = useForm<StockReceiptInput>({
    resolver: zodResolver(stockReceiptInput) as unknown as Resolver<StockReceiptInput>,
    defaultValues: defaults,
  });

  useEffect(() => {
    if (open) reset(defaults);
  }, [open, defaults, reset]);

  const type = useWatch({ control, name: "type" });
  const qty = useWatch({ control, name: "qty" });
  const unit = useWatch({ control, name: "unit" });

  // Live, exact conversion preview using the same engine as the server.
  const preview = useMemo(() => {
    if (!qty?.trim()) return null;
    try {
      const c = convertEntry({ qty, unit }, product.units, product.unitsVersion);
      return { ok: true as const, text: describeEquivalents(c.primaryMilli, product.units) };
    } catch (error) {
      return { ok: false as const, text: error instanceof ConversionError ? error.message : "Invalid quantity." };
    }
  }, [qty, unit, product.units, product.unitsVersion]);

  const activeGodowns = (godowns.data ?? []).filter((g) => g.status === "active");
  const activeBatches = (batches.data ?? []).filter((b) => b.status === "active");

  const onSubmit = handleSubmit(async (values) => {
    if (preview && !preview.ok) {
      setError("qty", { message: preview.text });
      return;
    }
    try {
      await create.mutateAsync({ ...values, batchId: values.batchId || null });
      toast.success(`${type === "OPENING" ? "Opening stock" : "Stock"} recorded: ${preview?.text ?? ""}`);
      onClose();
    } catch (error) {
      if (error instanceof ApiClientError && error.code.startsWith("conversion-")) {
        setError("qty", { message: error.message });
      } else {
        toast.error(error instanceof ApiClientError ? error.message : "Could not record stock.");
      }
    }
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!create.isPending}
      title="Add stock"
      description={`${product.name} · ${product.tileCode}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="add-stock-form" loading={create.isPending} disabled={!online}>
            Record stock
          </Button>
        </>
      }
    >
      <form id="add-stock-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <div role="radiogroup" aria-label="Type" className="grid grid-cols-2 gap-2">
          {(["OPENING", "PURCHASE"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              onClick={() => setValue("type", t)}
              className={cn(
                "rounded-control border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                type === t ? "border-primary bg-info-soft text-primary" : "border-border hover:bg-surface-muted",
              )}
            >
              {t === "OPENING" ? "Opening stock" : "Stock added"}
            </button>
          ))}
        </div>

        <Field id="stock-godown" label="Godown" error={errors.godownId ? "Select a godown" : undefined}>
          <Select id="stock-godown" invalid={Boolean(errors.godownId)} data-autofocus="" {...register("godownId")}>
            <option value="">Select…</option>
            {activeGodowns.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.code})
              </option>
            ))}
          </Select>
        </Field>

        <Field id="stock-batch" label="Batch" hint="Leave as “No batch” if this stock isn't tracked by batch">
          <Select
            id="stock-batch"
            {...register("batchId", { setValueAs: (v: string) => (v === UNBATCHED_VALUE ? null : v) })}
          >
            <option value={UNBATCHED_VALUE}>No batch</option>
            {activeBatches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batchCode}
                {b.shade ? ` · ${b.shade}` : ""}
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Field id="stock-qty" label="Quantity" error={errors.qty?.message}>
            <Input id="stock-qty" inputMode="decimal" placeholder="0" invalid={Boolean(errors.qty)} {...register("qty")} />
          </Field>
          <Field id="stock-unit" label="Unit">
            <Select id="stock-unit" className="min-w-28" {...register("unit")}>
              {enabledUnits(product.units).map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABEL[u].many}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {preview && (
          <div
            aria-live="polite"
            className={cn(
              "flex items-start gap-2 rounded-control px-3 py-2 text-sm",
              preview.ok ? "bg-surface-muted" : "bg-danger-soft text-danger",
            )}
          >
            {preview.ok ? (
              <ArrowRightLeft className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            ) : (
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <span>{preview.text}</span>
          </div>
        )}

        <Field id="stock-remarks" label="Remarks (optional)" error={errors.remarks?.message}>
          <Textarea id="stock-remarks" rows={2} placeholder="e.g. Invoice no., supplier" {...register("remarks")} />
        </Field>
      </form>
    </Dialog>
  );
}
