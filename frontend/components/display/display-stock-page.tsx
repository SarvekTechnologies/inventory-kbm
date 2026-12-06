"use client";

import { MonitorUp, Presentation, Search, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DisplayHeader, qtyText } from "@/frontend/components/display/display-shared";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import {
  EMPTY_DISPLAY_FILTERS,
  locationLabel,
  spotLabel,
  useDisplayLocations,
  useDisplayStock,
  type DisplayStockFilters,
} from "@/frontend/queries/display";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";

/** What is on display now: per tile, place and source godown. */
export function DisplayStockPage() {
  const [filters, setFilters] = useState<DisplayStockFilters>(EMPTY_DISPLAY_FILTERS);
  const q = useDebouncedValue(filters.q, 300);
  const stock = useDisplayStock({ ...filters, q });
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const sizes = (useMasterList("sizes").data ?? []).filter((s) => s.status === "active");
  const locations = useDisplayLocations().data ?? [];
  const rows = stock.data?.pages.flatMap((p) => p.rows) ?? [];
  const set = (patch: Partial<DisplayStockFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = JSON.stringify(filters) !== JSON.stringify(EMPTY_DISPLAY_FILTERS);
  const sum = (u: string) => rows.filter((r) => r.unit === u).reduce((n, r) => n + r.qty, 0);
  const onShow = [
    [sum("piece"), "piece", "pieces"],
    [sum("box"), "box", "boxes"],
    [sum("bag"), "bag", "bags"],
  ] as const;

  return (
    <div className="flex flex-col gap-4">
      <DisplayHeader
        icon={Presentation}
        title="Display stock"
        intro="Pieces in display areas. They are part of total stock, but not available in the godowns."
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin/display/return"
              className="inline-flex h-11 items-center gap-2 rounded-control border border-border px-4 font-medium hover:bg-surface-muted"
            >
              <Undo2 className="size-4" aria-hidden /> Return stock
            </Link>
            <Link
              href="/admin/display/transfer"
              className="inline-flex h-11 items-center gap-2 rounded-control bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <MonitorUp className="size-4" aria-hidden /> Transfer to display
            </Link>
          </div>
        }
      />

      <Card className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input aria-label="Tile code" className="h-12 pl-10 text-base" placeholder="Tile code" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <Select aria-label="Company" className="h-12 text-base" value={filters.companyId} onChange={(e) => set({ companyId: e.target.value })}>
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Size" className="h-12 text-base" value={filters.sizeId} onChange={(e) => set({ sizeId: e.target.value })}>
          <option value="">All sizes</option>
          {sizes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
        <Select aria-label="Display location" className="h-12 text-base" value={filters.locationId} onChange={(e) => set({ locationId: e.target.value })}>
          <option value="">All display locations</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {locationLabel(l)}
            </option>
          ))}
        </Select>
        {filtered && (
          <Button variant="ghost" className="justify-self-start" onClick={() => setFilters(EMPTY_DISPLAY_FILTERS)}>
            <X className="size-4" aria-hidden /> Clear filters
          </Button>
        )}
      </Card>

      {stock.isPending ? (
        <Skeleton className="h-64" />
      ) : stock.isError ? (
        <p role="alert" className="text-danger">
          {stock.error.message}
        </p>
      ) : rows.length === 0 ? (
        <Card className="p-8 text-center text-muted">{filtered ? "Nothing on display matches these filters." : "Nothing is on display yet."}</Card>
      ) : (
        <>
          <p className="text-sm text-muted">
            {rows.length} line{rows.length === 1 ? "" : "s"}
            {onShow.map(([n, one, many]) => (n > 0 ? ` · ${n.toLocaleString("en-IN")} ${n === 1 ? one : many} on display` : ""))}
            {stock.hasNextPage ? " (more below)" : ""}
          </p>
          <Card className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-sm text-muted">
                <tr className="border-b border-border">
                  <th className="p-3 font-medium">Tile</th>
                  <th className="p-3 font-medium">Company</th>
                  <th className="p-3 font-medium">Size</th>
                  <th className="p-3 font-medium">Display area</th>
                  <th className="p-3 font-medium">Exact location</th>
                  <th className="p-3 text-right font-medium">On display</th>
                  <th className="p-3 font-medium">From godown</th>
                  <th className="p-3 font-medium">Transferred</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={`${r.productId}-${r.locationId}-${r.sourceGodownId}`}>
                    <td className="p-3">
                      <span className="flex items-center gap-3">
                        <ProductThumb src={productImageUrl(r.imagePath)} alt="" className="size-12" zoomSrc={productImageUrl(r.imagePath, "full")} zoomCaption={r.tileCode} />
                        <Link href={`/admin/products/${r.productId}`} className="font-semibold hover:text-primary hover:underline">
                          {r.tileCode}
                        </Link>
                      </span>
                    </td>
                    <td className="p-3">{r.companyName}</td>
                    <td className="p-3">{r.sizeLabel}</td>
                    <td className="p-3">{r.location.area}</td>
                    <td className="p-3 text-sm">{spotLabel(r.location)}</td>
                    <td className="p-3 text-right font-semibold tabular-nums">{qtyText(r.qty, r)}</td>
                    <td className="p-3">{r.sourceGodown}</td>
                    <td className="p-3 text-sm whitespace-nowrap">{new Date(r.placedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
      {stock.hasNextPage && (
        <Button variant="outline" size="lg" className="self-center" loading={stock.isFetchingNextPage} onClick={() => void stock.fetchNextPage()}>
          Load more
        </Button>
      )}
    </div>
  );
}
