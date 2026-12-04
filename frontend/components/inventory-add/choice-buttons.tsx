"use client";

import { cn } from "@/frontend/lib/cn";

/** Large, plain radio buttons — easier than small dropdowns for 2–3 choices. */
export function ChoiceButtons<T extends string>({
  label,
  value,
  options,
  onChange,
  name,
}: {
  label: string;
  name: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex min-h-11 cursor-pointer flex-col justify-center rounded-control border px-4 py-2 text-sm",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary",
              value === o.value ? "border-primary bg-info-soft font-semibold text-foreground" : "border-border bg-surface hover:bg-surface-muted",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            <span>{o.label}</span>
            {o.hint && <span className="text-xs font-normal text-muted">{o.hint}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
