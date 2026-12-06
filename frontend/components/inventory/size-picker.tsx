"use client";

import { Check, ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/frontend/components/ui/input";
import { cn } from "@/frontend/lib/cn";
import { MAX_SIZE_FILTERS } from "@/shared/catalog";
import { normalizeSize } from "@/shared/normalize";

export interface SizeOption {
  id: string;
  label: string;
}

/**
 * Pick one or more sizes. Looks like the other filter selects; opens a
 * short list with a "type a size" box and a tick per size. The picked ids
 * are kept in the order of `sizes` (the natural size order).
 */
export function SizePicker({ sizes, value, onChange, className }: { sizes: readonly SizeOption[]; value: readonly string[]; onChange: (ids: string[]) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, [open]);

  const picked = sizes.filter((s) => value.includes(s.id));
  const typed = normalizeSize(find);
  const shown = typed ? sizes.filter((s) => normalizeSize(s.label).includes(typed)) : sizes;
  const full = value.length >= MAX_SIZE_FILTERS;

  const toggle = (id: string) => {
    const next = value.includes(id) ? value.filter((v) => v !== id) : [...value, id];
    // Keep the natural size order whatever order they were ticked in.
    onChange(sizes.filter((s) => next.includes(s.id)).map((s) => s.id));
  };

  const summary = picked.length === 0 ? "All sizes" : picked.length <= 2 ? picked.map((s) => s.label).join(", ") : `${picked.length} sizes`;

  return (
    <div ref={box} className={cn("relative", className)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        aria-label={`Size: ${summary}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-11 w-full items-center rounded-control border border-border bg-surface pr-9 pl-3 text-left text-base text-foreground",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        )}
      >
        <span className="truncate">{summary}</span>
      </button>
      <ChevronDown className={cn("pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted transition-transform", open && "rotate-180")} aria-hidden />

      {open && (
        <div id={listId} className="absolute top-full left-0 z-30 mt-1 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-card border border-border bg-surface p-2 shadow-lg">
          <Input aria-label="Type a size" placeholder="Type a size, e.g. 2x2" value={find} onChange={(e) => setFind(e.target.value)} autoFocus autoComplete="off" />
          <ul className="flex max-h-64 flex-col overflow-y-auto" aria-label="Sizes">
            {shown.length === 0 ? (
              <li className="px-2 py-3 text-sm text-muted">No size matches.</li>
            ) : (
              shown.map((s) => {
                const on = value.includes(s.id);
                return (
                  <li key={s.id}>
                    <label className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-2 hover:bg-surface-muted", !on && full && "cursor-not-allowed opacity-60")}>
                      <input type="checkbox" className="size-5" checked={on} disabled={!on && full} onChange={() => toggle(s.id)} />
                      <span className="flex-1">{s.label}</span>
                      {on && <Check className="size-4 text-primary" aria-hidden />}
                    </label>
                  </li>
                );
              })
            )}
          </ul>
          {full && <p className="px-2 text-xs text-muted">Up to {MAX_SIZE_FILTERS} sizes at once.</p>}
          {value.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="flex min-h-10 items-center gap-2 rounded-control px-2 text-sm text-muted hover:bg-surface-muted">
              <X className="size-4" aria-hidden /> All sizes
            </button>
          )}
        </div>
      )}
    </div>
  );
}
