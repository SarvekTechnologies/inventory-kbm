"use client";

import { History, Search, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { DisplayHeader, qtyText } from "@/frontend/components/display/display-shared";
import { shiftISTDate, todayISTDate } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import {
  EMPTY_HISTORY_FILTERS,
  locationLabel,
  useDeleteDisplayMovement,
  useDisplayHistory,
  useDisplayLocations,
  type DisplayHistoryFilters,
  type DisplayMovement,
} from "@/frontend/queries/display";
import { DATA_RETENTION_DAYS } from "@/shared/catalog";

/** Transfers to display and returns from the last 5 days, newest first. */
export function DisplayHistoryPage() {
  const toast = useToast();
  const today = useMemo(() => todayISTDate(), []);
  const minDay = useMemo(() => shiftISTDate(today, -(DATA_RETENTION_DAYS - 1)), [today]);
  const [filters, setFilters] = useState<DisplayHistoryFilters>(EMPTY_HISTORY_FILTERS);
  const [deleting, setDeleting] = useState<DisplayMovement | null>(null);
  const q = useDebouncedValue(filters.q, 300);
  const history = useDisplayHistory({ ...filters, q });
  const del = useDeleteDisplayMovement();
  const locations = useDisplayLocations().data ?? [];
  const items = history.data?.pages.flatMap((p) => p.items) ?? [];
  const set = (patch: Partial<DisplayHistoryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_HISTORY_FILTERS);

  return (
    <div className="flex flex-col gap-4">
      <DisplayHeader icon={History} title="Display history" intro={`Transfers to display and returns from the last ${DATA_RETENTION_DAYS} days.`} />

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
        <Input aria-label="From date" type="date" min={minDay} max={today} className="h-12 text-base" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        <Input aria-label="To date" type="date" min={minDay} max={today} className="h-12 text-base" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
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
                <th className="p-3 font-medium"><span className="sr-only">Delete</span></th>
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
                    <td className="p-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-danger"
                        aria-label={`Delete ${m.txnNo} permanently`}
                        title="Delete permanently"
                        onClick={() => setDeleting(m)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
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

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        dismissible={!del.isPending}
        title={deleting ? `Delete ${deleting.txnNo} permanently?` : ""}
        description="This permanently removes this display history entry from the database. Current display stock counts are not changed."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={del.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={async () => {
                if (!deleting) return;
                try {
                  await del.mutateAsync(deleting.id);
                  toast.success(`${deleting.txnNo} deleted from database.`);
                  setDeleting(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not delete entry.");
                }
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      />
    </div>
  );
}
