"use client";

import { showQty } from "@/frontend/components/products/stock-actions";
import { Search } from "lucide-react";
import { useState } from "react";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import { useProducts, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { EMPTY_PRODUCT_FILTERS, sizeFromSearch } from "@/shared/catalog";

/**
 * Find one tile: choose the company (optional), type part of the tile
 * code, tap the tile. Reads 10 at a time from the server.
 */
export function ProductFinder({ onPick, autoFocus }: { onPick: (p: ProductRow) => void; autoFocus?: boolean }) {
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const sizes = useMasterList("sizes").data ?? [];
  const [companyId, setCompanyId] = useState("");
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 300);
  const enabled = Boolean(companyId || debouncedQ.trim());
  // A typed size such as "2x2" shows that size's tiles rather than matching tile codes.
  const size = sizeFromSearch(debouncedQ, sizes);
  const products = useProducts({ ...EMPTY_PRODUCT_FILTERS, companyId, ...(size ? { sizeIds: [size.id] } : { q: debouncedQ }) }, enabled);
  const rows = products.data?.pages.flatMap((p) => p.rows) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,14rem)_1fr]">
        <Select aria-label="Company" className="h-12 text-base" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Tile code"
            className="h-12 pl-10 text-base"
            placeholder="Type the tile code or size"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus={autoFocus}
            autoComplete="off"
          />
        </div>
      </div>

      {!enabled ? (
        <p className="text-sm text-muted">Choose a company or type a tile code.</p>
      ) : products.isPending ? (
        <Skeleton className="h-32" />
      ) : products.isError ? (
        <p role="alert" className="text-danger">
          {products.error.message}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-muted">No tiles found.</p>
      ) : (
        <ul className="flex max-h-[26rem] flex-col gap-1 overflow-y-auto" aria-label="Matching tiles">
          {rows.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onPick(p)}
                className="flex w-full items-start gap-3 rounded-control border border-border p-2.5 text-left hover:border-primary hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-ring sm:items-center"
              >
                <ProductThumb src={productImageUrl(p.imagePath)} alt="" className="size-12 shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base leading-snug font-semibold text-foreground">{p.tileCode}</span>
                    <span className="block text-sm text-muted">
                      {p.companyName} · {p.sizeLabel}
                    </span>
                  </span>
                  <span className="text-sm font-semibold text-foreground tabular-nums sm:shrink-0 sm:text-right">
                    {showQty(p.totalQty, p)}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {products.hasNextPage && (
            <li>
              <Button variant="ghost" className="w-full" loading={products.isFetchingNextPage} onClick={() => void products.fetchNextPage()}>
                Load more
              </Button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
