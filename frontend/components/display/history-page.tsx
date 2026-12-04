"use client";

import { History, Search, X } from "lucide-react";
import { useState } from "react";
import { DisplayHeader, qtyText } from "@/frontend/components/display/display-shared";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import {
  EMPTY_HISTORY_FILTERS,
  locationLabel,
  useDisplayHistory,
  useDisplayLocations,
  type DisplayHistoryFilters,
} from "@/frontend/queries/display";

/** Every transfer to display and every return, newest first. Can't be edited. */
export function DisplayHistoryPage() {
  const [filters, setFilters] = useState<DisplayHistoryFilters>(EMPTY_HISTORY_FILTERS);
  const q = useDebouncedValue(filters.q, 300);
  const history = useDisplayHistory({ ...filters, q });
  const locations = useDisplayLocations().data ?? [];
  const items = history.data?.pages.flatMap((p) => p.items) ?? [];
  const set = (patch: Partial<DisplayHistoryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_HISTORY_FILTERS);

  return (
    <div className="flex flex-col gap-4">
      <DisplayHeader icon={History} title="Display history" intro="Every transfer to display and return to a godown. Entries can't be edited or deleted." />

      <Card className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Tile code or transaction id" className="h-12 pl-10 text-base" placeholder="Tile code or DSP-…" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <Select aria-label="Type" className="h-12 text-base" value={filters.kind} onChange={(e) => set({ kind: e.target.value as DisplayHistoryFilters["kind"] })}>
          <option value="">Transfers and returns</option>
          <option value="transfer">Transfers only</option>
          <option value="return">Returns only</option>
        </Select>
        <Select aria-label="Display location" className="h-12 text-base" value={filters.locationId} onChange={(e) => set({ locationId: e.target.value })}>
          <option value="">All display locations</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {locationLabel(l)}
            </option>
          ))}
        </Select>
        <Input aria-label="From date" type="date" className="h-12 text-base" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        <Input aria-label="To date" type="date" className="h-12 text-base" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
        {filtered && (
          <Button variant="ghost" className="justify-self-start" onClick={() => setFilters(EMPTY_HISTORY_FILTERS)}>
            <X className="size-4" aria-hidden /> Clear filters
          </Button>
        )}
      </Card>

      {history.isPending ? (
        <Skeleton className="h-64" />
      ) : history.isError ? (
        <p role="alert" className="text-danger">
          {history.error.message}
        </p>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-muted">{filtered ? "No entries match these filters." : "No display transfers yet."}</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-sm text-muted">
              <tr className="border-b border-border">
                <th className="p-3 font-medium">Transaction</th>
                <th className="p-3 font-medium">When</th>
                <th className="p-3 font-medium">Type</th>
                <th className="p-3 font-medium">Tile</th>
                <th className="p-3 text-right font-medium">Qty</th>
                <th className="p-3 font-medium">From</th>
                <th className="p-3 font-medium">To</th>
                <th className="p-3 font-medium">By / note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((m) => {
                const transfer = m.kind === "transfer";
                return (
                  <tr key={m.id}>
                    <td className="p-3 font-mono text-sm">{m.txnNo}</td>
                    <td className="p-3 text-sm whitespace-nowrap">{new Date(m.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</td>
                    <td className="p-3">
                      <Badge tone={transfer ? "info" : "success"}>{transfer ? "Transfer" : "Return"}</Badge>
                    </td>
                    <td className="p-3">
                      <span className="font-medium">{m.tileCode}</span>
                      <span className="block text-xs text-muted">{m.companyName}</span>
                    </td>
                    <td className="p-3 text-right font-semibold tabular-nums">{qtyText(m.qty, m)}</td>
                    <td className="p-3 text-sm">{transfer ? m.godown : m.location}</td>
                    <td className="p-3 text-sm">{transfer ? m.location : m.godown}</td>
                    <td className="p-3 text-sm text-muted">
                      {m.byName ?? ""}
                      {m.note ? `${m.byName ? " · " : ""}${m.note}` : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {history.hasNextPage && (
        <Button variant="outline" size="lg" className="self-center" loading={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          Load more
        </Button>
      )}
    </div>
  );
}
