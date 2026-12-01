"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm, type FieldValues, type Resolver } from "react-hook-form";
import { Button } from "@/frontend/components/ui/button";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import type { MasterScreenConfig } from "@/frontend/config/master-data-screens";
import { useCreateMaster, useUpdateMaster } from "@/frontend/queries/master-data";
import { MASTER_INPUT, type MasterRecord, type MasterType } from "@/shared/master-data";
import { useToast } from "@/frontend/components/ui/toast";

interface Props<T extends MasterType> {
  config: MasterScreenConfig<T>;
  open: boolean;
  /** null = create mode */
  record: MasterRecord<T> | null;
  onClose: () => void;
}

export function MasterFormDialog<T extends MasterType>({ config, open, record, onClose }: Props<T>) {
  const toast = useToast();
  const online = useOnlineStatus();
  const create = useCreateMaster(config.type);
  const update = useUpdateMaster(config.type);
  const saving = create.isPending || update.isPending;

  const form = useForm<FieldValues>({
    resolver: zodResolver(MASTER_INPUT[config.type]) as unknown as Resolver<FieldValues>,
    defaultValues: config.defaults,
  });
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isDirty },
  } = form;

  // Load the record (or blank defaults) whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    const values: Record<string, unknown> = { ...config.defaults };
    if (record) for (const f of config.fields) values[f.key] = (record as unknown as Record<string, unknown>)[f.key] ?? values[f.key];
    reset(values);
  }, [open, record, config, reset]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      if (record) {
        // Send only changed fields.
        const patch: Record<string, unknown> = {};
        for (const f of config.fields) {
          if (values[f.key] !== (record as unknown as Record<string, unknown>)[f.key]) patch[f.key] = values[f.key];
        }
        if (Object.keys(patch).length === 0) return onClose();
        await update.mutateAsync({ id: record.id, patch });
        toast.success(`${config.singular} updated.`);
      } else {
        await create.mutateAsync(values);
        toast.success(`${config.singular} added.`);
      }
      onClose();
    } catch (error) {
      const message = error instanceof ApiClientError ? error.message : "Could not save. Please try again.";
      if (error instanceof ApiClientError && error.code === "duplicate") {
        // Attach the message to the first unique field so it shows inline.
        setError(config.fields[0]!.key, { message });
      } else {
        toast.error(message);
      }
    }
  });

  const formId = `master-form-${config.type}`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!saving}
      title={record ? `Edit ${config.singular.toLowerCase()}` : `Add ${config.singular.toLowerCase()}`}
      description={!online ? "You are offline. Changes can't be saved until you reconnect." : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={saving} disabled={!online || (record !== null && !isDirty)}>
            {record ? "Save changes" : `Add ${config.singular.toLowerCase()}`}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {config.fields.map((f, i) => {
          const id = `${formId}-${f.key}`;
          const error = errors[f.key]?.message as string | undefined;
          const describedBy = error ? `${id}-error` : f.hint ? `${id}-hint` : undefined;
          return (
            <Field key={f.key} id={id} label={f.label} hint={f.hint} error={error}>
              {f.kind === "textarea" ? (
                <Textarea id={id} invalid={Boolean(error)} aria-describedby={describedBy} {...register(f.key)} />
              ) : (
                <Input
                  id={id}
                  type={f.kind === "number" ? "number" : "text"}
                  inputMode={f.kind === "number" ? "numeric" : undefined}
                  placeholder={f.placeholder}
                  invalid={Boolean(error)}
                  aria-describedby={describedBy}
                  data-autofocus={i === 0 ? "" : undefined}
                  {...register(f.key, f.kind === "number" ? { valueAsNumber: true } : undefined)}
                />
              )}
            </Field>
          );
        })}
      </form>
    </Dialog>
  );
}
