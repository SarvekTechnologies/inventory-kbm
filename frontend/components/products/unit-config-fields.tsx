"use client";

import { ArrowRightLeft } from "lucide-react";
import { useFormContext, useWatch } from "react-hook-form";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { cn } from "@/frontend/lib/cn";
import type { ProductInput } from "@/shared/products";
import { describeUnitConfig, UNIT_LABEL, UNITS, type Unit } from "@/shared/units";

/** Primary unit, alternative units, box definition and entry precision. */
export function UnitConfigFields() {
  const {
    register,
    setValue,
    getValues,
    control,
    formState: { errors },
  } = useFormContext<ProductInput>();
  const primary = useWatch({ control, name: "units.primary" });
  const alternatives = useWatch({ control, name: "units.alternatives" }) ?? [];
  const piecesPerBox = useWatch({ control, name: "units.piecesPerBox" });
  const sqftPerBox = useWatch({ control, name: "units.sqftPerBox" });
  const unitErrors = errors.units;

  function choosePrimary(unit: Unit) {
    setValue("units.primary", unit, { shouldDirty: true, shouldValidate: true });
    // A unit can't be both primary and alternative.
    setValue(
      "units.alternatives",
      (getValues("units.alternatives") ?? []).filter((u) => u !== unit),
      { shouldDirty: true },
    );
  }

  function toggleAlternative(unit: Unit, on: boolean) {
    const current = getValues("units.alternatives") ?? [];
    setValue("units.alternatives", on ? [...current, unit] : current.filter((u) => u !== unit), {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  const enabled: Unit[] = [primary, ...alternatives];
  const summaryValid = Number.isInteger(piecesPerBox) && piecesPerBox > 0 && /^\d+(\.\d{1,3})?$/.test(sqftPerBox ?? "");

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Primary unit (stock is kept in this unit)</legend>
        <div role="radiogroup" className="grid grid-cols-3 gap-2">
          {UNITS.map((u) => (
            <button
              key={u}
              type="button"
              role="radio"
              aria-checked={primary === u}
              onClick={() => choosePrimary(u)}
              className={cn(
                "rounded-control border px-3 py-2 text-sm font-medium capitalize transition-colors",
                "focus-visible:outline-2 focus-visible:outline-ring",
                primary === u ? "border-primary bg-info-soft text-primary" : "border-border hover:bg-surface-muted",
              )}
            >
              {UNIT_LABEL[u].many}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Other units staff may use</legend>
        <div className="flex flex-wrap gap-4">
          {UNITS.filter((u) => u !== primary).map((u) => (
            <label key={u} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={alternatives.includes(u)}
                onChange={(e) => toggleAlternative(u, e.target.checked)}
              />
              <span className="capitalize">{UNIT_LABEL[u].many}</span>
            </label>
          ))}
        </div>
        {unitErrors?.alternatives?.message && (
          <p role="alert" className="text-xs text-danger">
            {unitErrors.alternatives.message}
          </p>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="piecesPerBox" label="Pieces in 1 box" error={unitErrors?.piecesPerBox?.message}>
          <Input
            id="piecesPerBox"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            invalid={Boolean(unitErrors?.piecesPerBox)}
            {...register("units.piecesPerBox", { valueAsNumber: true })}
          />
        </Field>
        <Field id="sqftPerBox" label="Sq ft covered by 1 box" error={unitErrors?.sqftPerBox?.message}>
          <Input
            id="sqftPerBox"
            inputMode="decimal"
            placeholder="e.g. 16 or 15.5"
            invalid={Boolean(unitErrors?.sqftPerBox)}
            {...register("units.sqftPerBox")}
          />
        </Field>
      </div>

      <div
        className="flex items-center gap-2 rounded-control bg-surface-muted px-3 py-2 text-sm"
        aria-live="polite"
      >
        <ArrowRightLeft className="size-4 shrink-0 text-primary" aria-hidden />
        {summaryValid ? describeUnitConfig({ piecesPerBox, sqftPerBox }) : "Enter pieces and sq ft per box"}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Decimal places allowed when entering quantities</legend>
        <div className="grid grid-cols-3 gap-3">
          {UNITS.map((u) => (
            <label key={u} className={cn("flex flex-col gap-1 text-xs", !enabled.includes(u) && "opacity-50")}>
              <span className="capitalize text-muted">{UNIT_LABEL[u].many}</span>
              <Select
                disabled={!enabled.includes(u)}
                {...register(`units.precision.${u}`, { setValueAs: (v) => Number(v) })}
              >
                {[0, 1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "Whole only" : `${n} dp`}
                  </option>
                ))}
              </Select>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
