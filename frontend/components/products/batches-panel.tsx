"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Power, PowerOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { useCreateBatch, useProductBatches, useUpdateBatch } from "@/frontend/queries/stock";
import type { Product } from "@/shared/products";
import { batchInput, type Batch, type BatchInput } from "@/shared/stock";

const EMPTY: BatchInput = { batchCode: "", shade: "", notes: "" };

/** Optional batches for one product (shade/lot tracking). */
export function BatchesPanel({ product }: { product: Product }) {
  const online = useOnlineStatus();
  const toast = useToast();
  const batches = useProductBatches(product.id);
  const create = useCreateBatch(product.id);
  const update = useUpdateBatch(product.id);
  const [editing, setEditing] = useState<Batch | null>(null);
  const [open, setOpen] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<BatchInput>({ resolver: zodResolver(batchInput) as unknown as Resolver<BatchInput>, defaultValues: EMPTY });

  useEffect(() => {
    if (open) reset(editing ? { batchCode: editing.batchCode, shade: editing.shade, notes: editing.notes } : EMPTY);
  }, [open, editing, reset]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      if (editing) {
        await update.mutateAsync({ id: editing.id, patch: values });
        toast.success("Batch updated.");
      } else {
        await create.mutateAsync(values);
        toast.success("Batch added.");
      }
      setOpen(false);
    } catch (error) {
      if (error instanceof ApiClientError && error.code === "duplicate") setError("batchCode", { message: error.message });
      else toast.error(error instanceof ApiClientError ? error.message : "Could not save the batch.");
    }
  });

  async function toggle(b: Batch) {
    try {
      await update.mutateAsync({ id: b.id, patch: { status: b.status === "active" ? "inactive" : "active" } });
      toast.success(b.status === "active" ? "Batch deactivated." : "Batch reactivated.");
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not change the batch.");
    }
  }

  const saving = create.isPending || update.isPending;

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle>Batches</CardTitle>
          <CardDescription>Optional. Stock in different batches is always kept separate.</CardDescription>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!online}
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          <Plus className="size-4" aria-hidden /> Add batch
        </Button>
      </CardHeader>
      <CardContent>
        {batches.isPending ? (
          <Skeleton className="h-16" />
        ) : (batches.data ?? []).length === 0 ? (
          <p className="text-sm text-muted">No batches. Stock is recorded without a batch.</p>
        ) : (
          <ul className="divide-y divide-border">
            {batches.data!.map((b) => (
              <li key={b.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <span className="font-mono text-sm font-medium">{b.batchCode}</span>
                  {b.shade && <span className="ml-2 text-sm text-muted">Shade {b.shade}</span>}
                  {b.status === "inactive" && <Badge className="ml-2">Inactive</Badge>}
                  {b.notes && <p className="truncate text-xs text-muted">{b.notes}</p>}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!online}
                    onClick={() => {
                      setEditing(b);
                      setOpen(true);
                    }}
                  >
                    <Pencil className="size-3.5" aria-hidden /> Edit
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!online || update.isPending} onClick={() => toggle(b)}>
                    {b.status === "active" ? <PowerOff className="size-3.5" aria-hidden /> : <Power className="size-3.5" aria-hidden />}
                    {b.status === "active" ? "Deactivate" : "Reactivate"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        dismissible={!saving}
        title={editing ? "Edit batch" : "Add batch"}
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="batch-form" loading={saving} disabled={!online}>
              {editing ? "Save" : "Add batch"}
            </Button>
          </>
        }
      >
        <form id="batch-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field id="batchCode" label="Batch code" error={errors.batchCode?.message}>
            <Input id="batchCode" data-autofocus="" invalid={Boolean(errors.batchCode)} placeholder="e.g. B-2026-11" {...register("batchCode")} />
          </Field>
          <Field id="shade" label="Shade (optional)" error={errors.shade?.message}>
            <Input id="shade" {...register("shade")} />
          </Field>
          <Field id="batchNotes" label="Notes (optional)" error={errors.notes?.message}>
            <Textarea id="batchNotes" rows={2} {...register("notes")} />
          </Field>
        </form>
      </Dialog>
    </Card>
  );
}
