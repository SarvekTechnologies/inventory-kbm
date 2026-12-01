"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import { cn } from "@/frontend/lib/cn";
import { useInventory } from "@/frontend/queries/inventory";
import { formatQuantity } from "@/shared/conversion";
import { EMPTY_FILTERS } from "@/shared/inventory";
import type { Product } from "@/shared/products";
import { ProductThumb } from "./product-thumb";

/** Index-backed product search used by pickers (slips, transfers, adjustments, ledger filter). */
export function ProductSearchList({ onSelect, autoFocus = true }: { onSelect: (p: Product) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const debounced = useDebouncedValue(q, 300);
  const list = useInventory({ ...EMPTY_FILTERS, q: debounced });
  const products = (list.data?.pages ?? []).flatMap((p) => p.items).flatMap((i) => (i.kind === "product" ? [i.product] : []));

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input
          data-autofocus={autoFocus ? "" : undefined}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Tile code, product, company or size…"
          aria-label="Search products"
          className="pl-9"
          autoComplete="off"
        />
      </div>
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : products.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">No products found.</p>
      ) : (
        <ul className="-mx-2 max-h-[50dvh] overflow-y-auto">
          {products.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p)}
                className="flex w-full items-center gap-3 rounded-control px-2 py-2 text-left hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ProductThumb src={p.primaryThumbUrl} alt="" className="size-11" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.name}</p>
                  <p className="truncate text-xs text-muted">
                    <span className="font-mono">{p.tileCode}</span> · {p.companyName} · {p.sizeLabel}
                  </p>
                </div>
                <span className={cn("tabular text-xs", p.totalStockMilli > 0 ? "text-muted" : "text-danger")}>
                  {formatQuantity(p.totalStockMilli ?? 0, p.units.primary)}
                </span>
              </button>
            </li>
          ))}
          {list.hasNextPage && (
            <li className="p-2 text-center">
              <Button size="sm" variant="ghost" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
                Show more
              </Button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
