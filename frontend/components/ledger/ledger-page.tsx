"use client";

import { BookOpenText, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { ProductSearchList } from "@/frontend/components/products/product-search-list";
import { useLedger } from "@/frontend/queries/ledger";
import { useMasterList } from "@/frontend/queries/master-data";
import { useStaffList } from "@/frontend/queries/staff";
import type { MasterRecord } from "@/shared/master-data";
import { MOVEMENT_LABEL, MOVEMENT_TYPES, type MovementType } from "@/shared/stock";
import { EMPTY_LEDGER_FILTERS, type LedgerFilters } from "@/shared/stock-ops";
import { MovementList } from "./movement-list";

/** Permanent stock movement ledger with date/product/godown/staff/type filters. */
export function LedgerPage() {
  const [filters, setFilters] = useState<LedgerFilters>(EMPTY_LEDGER_FILTERS);
  const [productLabel, setProductLabel] = useState("");
  const [picking, setPicking] = useState(false);
  const q = useLedger(filters);
  const godowns = useMasterList("godowns");
  const staff = useStaffList();
  const set = (patch: Partial<LedgerFilters>) => setFilters((f) => ({ ...f, ...patch }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
          <BookOpenText className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Stock ledger</h1>
          <p className="text-sm text-muted">Every stock change ever made, with balances before and after. Entries can&apos;t be edited or deleted.</p>
        </div>
      </div>

      <Card className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-xs text-muted">
          From
          <Input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          To
          <Input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Product
          {filters.productId ? (
            <span className="flex h-10 items-center justify-between gap-2 rounded-control border border-border bg-surface px-3 text-sm text-foreground">
              <span className="truncate">{productLabel}</span>
              <button type="button" aria-label="Clear product filter" onClick={() => set({ productId: "" })}>
                <X className="size-4 text-muted" />
              </button>
            </span>
          ) : (
            <Button variant="outline" onClick={() => setPicking(true)} className="justify-start font-normal text-muted">
              Any product
            </Button>
          )}
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Godown
          <Select value={filters.godownId} onChange={(e) => set({ godownId: e.target.value })}>
            <option value="">Any godown</option>
            {(godowns.data ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {(g as MasterRecord<"godowns">).name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          By
          <Select value={filters.performedBy} onChange={(e) => set({ performedBy: e.target.value })}>
            <option value="">Anyone</option>
            {(staff.data ?? []).map((s) => (
              <option key={s.uid} value={s.uid}>
                {s.displayName}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Type
          <Select value={filters.type} onChange={(e) => set({ type: e.target.value as MovementType | "" })}>
            <option value="">Any type</option>
            {MOVEMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {MOVEMENT_LABEL[t]}
              </option>
            ))}
          </Select>
        </label>
      </Card>

      <Card className="px-4">
        <MovementList q={q} empty="No movements match these filters." />
      </Card>

      <Dialog open={picking} onClose={() => setPicking(false)} title="Filter by product">
        <ProductSearchList
          onSelect={(p) => {
            set({ productId: p.id });
            setProductLabel(`${p.tileCode} · ${p.name}`);
            setPicking(false);
          }}
        />
      </Dialog>
    </div>
  );
}
