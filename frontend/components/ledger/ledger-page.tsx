"use client";

import { BookOpenText, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ProductFinder } from "@/frontend/components/products/product-finder";
import { shiftISTDate, todayISTDate } from "@/frontend/components/slips/slip-status-badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { cn } from "@/frontend/lib/cn";
import { EMPTY_LEDGER_FILTERS, useDeleteStockMovement, useLedger, type LedgerFilters } from "@/frontend/queries/ledger";
import { useMasterList } from "@/frontend/queries/master-data";
import { MOVEMENT_LABEL, movementDirectionLabel, type Movement } from "@/frontend/queries/stock";
import { formatHistoryQty } from "@/shared/boxes";
import { DATA_RETENTION_DAYS } from "@/shared/catalog";

/** Stock changes from the last 5 days, newest first. */
export function LedgerPage() {
  const toast = useToast();
  const searchParams = useSearchParams();
  const initialKind = searchParams.get("kind") ?? "";
  const validInitialKind = initialKind && initialKind in MOVEMENT_LABEL ? (initialKind as Movement["kind"]) : "";
  const today = useMemo(() => todayISTDate(), []);
  const minDay = useMemo(() => shiftISTDate(today, -(DATA_RETENTION_DAYS - 1)), [today]);
  const [filters, setFilters] = useState<LedgerFilters>(() => ({
    ...EMPTY_LEDGER_FILTERS,
    kind: validInitialKind,
  }));
  const [productLabel, setProductLabel] = useState("");
  const [picking, setPicking] = useState(false);
  const [deleting, setDeleting] = useState<Movement | null>(null);
  const ledger = useLedger(filters);
  const del = useDeleteStockMovement();
  const godowns = useMasterList("godowns").data ?? [];
  const items = ledger.data?.pages.flatMap((p) => p.items) ?? [];
  const set = (patch: Partial<LedgerFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_LEDGER_FILTERS);

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <BookOpenText className="size-6 text-primary" aria-hidden /> Stock history
        </h1>
        <p className="text-muted">
          Stock changes from the last {DATA_RETENTION_DAYS} days showing previous stock (before), received or deducted boxes, and balance after.
        </p>
      </header>

      <Card className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <Button variant="outline" size="lg" className="justify-start truncate" onClick={() => setPicking(true)}>
          {filters.productId ? productLabel : "Any tile"}
        </Button>
        <Select aria-label="Godown" className="h-12 text-base" value={filters.godownId} onChange={(e) => set({ godownId: e.target.value })}>
          <option value="">All godowns</option>
          {godowns.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Kind of change" className="h-12 text-base" value={filters.kind} onChange={(e) => set({ kind: e.target.value as LedgerFilters["kind"] })}>
          <option value="">All changes</option>
          {(Object.keys(MOVEMENT_LABEL) as Movement["kind"][]).map((k) => (
            <option key={k} value={k}>
              {MOVEMENT_LABEL[k]}
            </option>
          ))}
        </Select>
        <Input aria-label="From date" type="date" min={minDay} max={today} className="h-12 text-base" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
        <Input aria-label="To date" type="date" min={minDay} max={today} className="h-12 text-base" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
        {filtered && (
          <Button variant="ghost" className="justify-self-start" onClick={() => setFilters(EMPTY_LEDGER_FILTERS)}>
            <X className="size-4" aria-hidden /> Clear filters
          </Button>
        )}
      </Card>

      {ledger.isPending ? (
        <Skeleton className="h-64" />
      ) : ledger.isError ? (
        <p role="alert" className="text-danger">
          {ledger.error.message}
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-card border border-dashed border-border p-8 text-center text-muted">No stock changes found.</p>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-sm text-muted">
              <tr className="border-b border-border">
                <th className="p-3 font-medium">When</th>
                <th className="p-3 font-medium">Tile</th>
                <th className="p-3 font-medium">Godown</th>
                <th className="p-3 font-medium">Action / Slip</th>
                <th className="p-3 text-right font-medium">Before</th>
                <th className="p-3 text-right font-medium">Change (+ / −)</th>
                <th className="p-3 text-right font-medium">Now (After)</th>
                <th className="p-3 font-medium">By / note</th>
                <th className="p-3 font-medium"><span className="sr-only">Delete</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((m) => {
                const isIn = m.qtyChange > 0;
                const boxSpec = { unit: m.unit, piecesPerBox: m.piecesPerBox };
                const beforeText = formatHistoryQty(m.qtyBefore, boxSpec);
                const changeText = formatHistoryQty(Math.abs(m.qtyChange), boxSpec);
                const afterText = formatHistoryQty(m.qtyAfter, boxSpec);
                const direction = movementDirectionLabel(m.kind, m.qtyChange);
                const details = [m.byName, m.customerName ? `Customer: ${m.customerName}` : null, m.note]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr key={m.id} className="hover:bg-surface-muted/30">
                    <td className="p-3 text-sm whitespace-nowrap tabular-nums">
                      {new Date(m.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}
                    </td>
                    <td className="p-3 font-medium whitespace-nowrap">
                      {m.productId ? (
                        <Link href={`/admin/products/${m.productId}`} className="hover:text-primary hover:underline">
                          {m.tileCode}
                        </Link>
                      ) : (
                        m.tileCode
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">{m.godownName}</td>
                    <td className="p-3 whitespace-nowrap">
                      {m.slipId ? (
                        <Link href={`/admin/slips/${m.slipId}`} className="font-medium text-primary underline">
                          {MOVEMENT_LABEL[m.kind]}
                          {m.slipNo ? ` (${m.slipNo})` : ""}
                        </Link>
                      ) : (
                        MOVEMENT_LABEL[m.kind]
                      )}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap text-muted tabular-nums">{beforeText}</td>
                    <td
                      className={cn(
                        "p-3 text-right whitespace-nowrap tabular-nums",
                        isIn ? "text-success" : "text-danger",
                      )}
                    >
                      <span className="block font-semibold">
                        {isIn ? "+" : "−"}
                        {changeText}
                      </span>
                      <span className="block text-xs font-normal text-muted">{direction}</span>
                    </td>
                    <td className="p-3 text-right font-semibold whitespace-nowrap text-foreground tabular-nums">
                      {afterText}
                    </td>
                    <td className="p-3 text-sm text-muted">{details}</td>
                    <td className="p-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-danger"
                        aria-label={`Delete history entry for ${m.tileCode}`}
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
      {ledger.hasNextPage && (
        <Button variant="outline" size="lg" className="self-center" loading={ledger.isFetchingNextPage} onClick={() => void ledger.fetchNextPage()}>
          Load more
        </Button>
      )}

      <Dialog open={picking} onClose={() => setPicking(false)} title="Choose a tile" className="max-w-2xl">
        <div className="flex flex-col gap-3">
          {filters.productId && (
            <Button
              variant="ghost"
              className="self-start"
              onClick={() => {
                set({ productId: "" });
                setPicking(false);
              }}
            >
              Show every tile
            </Button>
          )}
          <ProductFinder
            autoFocus
            onPick={(p) => {
              setProductLabel(`${p.tileCode} · ${p.companyName}`);
              set({ productId: p.id });
              setPicking(false);
            }}
          />
        </div>
      </Dialog>

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        dismissible={!del.isPending}
        title="Delete stock history entry permanently?"
        description="This permanently deletes this history row from the database. Current godown stock counts are not changed."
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
                  toast.success("History entry deleted from database.");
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
