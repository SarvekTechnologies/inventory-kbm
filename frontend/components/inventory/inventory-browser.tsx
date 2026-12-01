"use client";

import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { AlertTriangle, Boxes, CloudOff, RefreshCw, Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import { useMasterList } from "@/frontend/queries/master-data";
import { useInventory, type InventoryItem } from "@/frontend/queries/inventory";
import {
  EMPTY_FILTERS,
  filtersFromParams,
  filtersToParams,
  hasActiveFilters,
  type InventoryFilters,
} from "@/shared/inventory";
import type { MasterRecord } from "@/shared/master-data";
import { ExportButton } from "@/frontend/components/excel/export-button";
import { InventoryRow } from "./inventory-row";
import { ProductStockDialog } from "./product-stock-dialog";

interface Props {
  area: "admin" | "staff";
  /** Admin opens the product page; staff open a read-only stock dialog. */
  onOpenProduct?: "page" | "dialog";
}

const STORAGE_KEY = (area: string) => `kbm:inventory-filters:${area}`;

/**
 * Inventory list for staff and admins: universal search + filters, cursor
 * pagination (20 at a time) with infinite scroll, virtualised rows.
 * Filters live in the URL (shareable, survive reloads) and are restored
 * from sessionStorage when returning to the page.
 */
export function InventoryBrowser({ area, onOpenProduct = "dialog" }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const isAdmin = area === "admin";
  const filters = useMemo(() => filtersFromParams(new URLSearchParams(params.toString()), isAdmin), [params, isAdmin]);

  // The newest filters we know of. The URL-derived `filters` can lag behind a
  // push for a render; anything that builds on "the current filters" must use
  // this ref, or it would re-push stale values.
  const latest = useRef(filters);
  useEffect(() => {
    latest.current = filters; // URL changed (push, back/forward, restore)
  }, [filters]);

  // Filters live in the URL, but changing them must NOT ask the server for a
  // new page: the list is fetched in the browser, and a server round trip
  // would break filtering offline. history.replaceState updates the URL and
  // Next.js keeps useSearchParams in sync with it.
  const writeUrl = useCallback(
    // `null` state as documented — passing Next's own state makes it ignore the call.
    (qs: string) => window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname),
    [pathname],
  );

  const setFilters = useCallback(
    (next: InventoryFilters) => {
      latest.current = next;
      const qs = filtersToParams(next).toString();
      try {
        sessionStorage.setItem(STORAGE_KEY(area), qs);
      } catch {
        /* storage unavailable */
      }
      writeUrl(qs);
    },
    [area, writeUrl],
  );

  // Restore the last filters when arriving without any (e.g. via the nav).
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (params.toString()) return;
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY(area));
      if (saved) writeUrl(saved);
    } catch {
      /* storage unavailable */
    }
  }, [area, params, writeUrl]);

  // Debounced free-text inputs.
  const [q, setQ] = useState(filters.q);
  const [batch, setBatch] = useState(filters.batch);
  // When the URL changes from outside (restore, back/forward, clear),
  // adopt its values (React's "adjust state during render" pattern).
  const [seen, setSeen] = useState({ q: filters.q, batch: filters.batch });
  if (seen.q !== filters.q || seen.batch !== filters.batch) {
    setSeen({ q: filters.q, batch: filters.batch });
    setQ(filters.q);
    setBatch(filters.batch);
  }
  const debouncedQ = useDebouncedValue(q, 300);
  const debouncedBatch = useDebouncedValue(batch, 400);
  useEffect(() => {
    // Push only once the debounce has settled on what is currently typed.
    const settled = debouncedQ === q && debouncedBatch === batch;
    const current = latest.current;
    if (settled && (debouncedQ !== current.q || debouncedBatch !== current.batch)) {
      setFilters({ ...current, q: debouncedQ, batch: debouncedBatch });
    }
    // Only react to the debounced text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ, debouncedBatch]);

  const companies = useMasterList("companies");
  const categories = useMasterList("categories");
  const sizes = useMasterList("sizes");
  const godowns = useMasterList("godowns");
  const godownNames = useMemo(
    () => new Map((godowns.data ?? []).map((g) => [g.id, (g as MasterRecord<"godowns">).name])),
    [godowns.data],
  );

  const list = useInventory(filters);
  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: InventoryItem[] = [];
    for (const page of list.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.key)) {
          seen.add(item.key);
          out.push(item);
        }
      }
    }
    return out;
  }, [list.data]);
  const fromCache = list.data?.pages.some((p) => p.fromCache) ?? false;

  // ── Virtualised list + infinite scroll ───────────────────────────────
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  useLayoutEffect(() => {
    setScrollMargin(listRef.current?.offsetTop ?? 0);
  }, [list.isPending]);

  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: () => 92,
    overscan: 8,
    scrollMargin,
    getItemKey: (i) => items[i]!.key,
  });

  const sentinelRef = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = list;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage || isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      (entries) => {
        // Guard against duplicate requests while one is in flight.
        if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError, items.length]);

  const [openProductId, setOpenProductId] = useState<string | null>(null);
  const openProduct = useCallback(
    (id: string) => (onOpenProduct === "page" ? router.push(`/admin/products/${id}`) : setOpenProductId(id)),
    [onOpenProduct, router],
  );

  function clearAll() {
    setQ("");
    setBatch("");
    setFilters({ ...EMPTY_FILTERS });
  }

  const select = (key: "companyId" | "categoryId" | "sizeId" | "godownId", label: string, rows: MasterRecord[] | undefined, text: (r: MasterRecord) => string) => (
    <Select
      aria-label={label}
      value={filters[key]}
      onChange={(e) => setFilters({ ...latest.current, [key]: e.target.value })}
    >
      <option value="">All {label.toLowerCase()}</option>
      {(rows ?? [])
        .filter((r) => r.status === "active" || r.id === filters[key])
        .map((r) => (
          <option key={r.id} value={r.id}>
            {text(r)}
          </option>
        ))}
    </Select>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
          <Boxes className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Inventory</h1>
          <p className="text-sm text-muted">Search by tile code, name, company or size. Tap an item for stock by godown and batch.</p>
        </div>
        {isAdmin && (
          <ExportButton kind="inventory" params={filtersToParams(filters)} className="ml-auto shrink-0">
            Export
          </ExportButton>
        )}
      </div>

      <Card className="flex flex-col gap-3 p-3 sm:p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tile code, product, company or size…"
            aria-label="Search inventory"
            className="h-11 pl-9 text-base sm:text-sm"
            autoComplete="off"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
          {select("companyId", "Companies", companies.data, (r) => (r as MasterRecord<"companies">).name)}
          {select("categoryId", "Categories", categories.data, (r) => (r as MasterRecord<"categories">).name)}
          {select("sizeId", "Sizes", sizes.data, (r) => (r as MasterRecord<"sizes">).label)}
          {select("godownId", "Godowns", godowns.data, (r) => (r as MasterRecord<"godowns">).name)}
          <Input value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="Batch code" aria-label="Batch code" />
          {isAdmin ? (
            <Select
              aria-label="Product status"
              value={filters.status}
              onChange={(e) => setFilters({ ...latest.current, status: e.target.value as "active" | "inactive" })}
            >
              <option value="active">Active products</option>
              <option value="inactive">Inactive products</option>
            </Select>
          ) : (
            <span className="hidden lg:block" />
          )}
        </div>
        {hasActiveFilters(filters) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              {filters.godownId || filters.batch
                ? "Showing stock lines in the selected godown/batch (only lines with stock)."
                : "Showing products."}
            </span>
            <Button variant="ghost" size="sm" onClick={clearAll}>
              <X className="size-3.5" aria-hidden /> Clear all
            </Button>
          </div>
        )}
      </Card>

      {fromCache && (
        <p className="flex items-center gap-2 rounded-control bg-warning-soft px-3 py-2 text-sm text-warning" role="status">
          <CloudOff className="size-4" aria-hidden /> Showing saved data — stock may have changed since it was last synced.
        </p>
      )}

      {list.isPending ? (
        <Card className="divide-y divide-border" aria-busy="true" aria-label="Loading inventory">
          {Array.from({ length: 6 }, (_, i) => (
            <RowSkeleton key={i} />
          ))}
        </Card>
      ) : list.isError && items.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <AlertTriangle className="size-6 text-danger" aria-hidden />
          <p className="text-sm">Could not load inventory.</p>
          <Button variant="outline" size="sm" onClick={() => list.refetch()} loading={list.isRefetching}>
            <RefreshCw className="size-4" aria-hidden /> Retry
          </Button>
        </Card>
      ) : items.length === 0 && !hasNextPage ? (
        <Card className="p-8 text-center text-sm text-muted">
          {hasActiveFilters(filters) ? "Nothing matches these filters." : "No products in inventory yet."}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((v) => (
              <div
                key={v.key}
                data-index={v.index}
                ref={virtualizer.measureElement}
                className="absolute inset-x-0 top-0 border-b border-border last:border-0"
                style={{ transform: `translateY(${v.start - virtualizer.options.scrollMargin}px)` }}
              >
                <InventoryRow item={items[v.index]!} godownNames={godownNames} onOpen={openProduct} />
              </div>
            ))}
          </div>
          {isFetchingNextPage && (
            <div className="divide-y divide-border border-t border-border" aria-busy="true" aria-label="Loading more">
              <RowSkeleton />
              <RowSkeleton />
            </div>
          )}
          {isFetchNextPageError && (
            <div className="flex items-center justify-center gap-3 border-t border-border p-3 text-sm">
              <span className="text-danger">Couldn&apos;t load more.</span>
              <Button variant="outline" size="sm" onClick={() => fetchNextPage()}>
                Retry
              </Button>
            </div>
          )}
        </Card>
      )}

      <div ref={sentinelRef} aria-hidden className="h-px" />
      {/* Auto-loads on scroll; the button is the accessible / fallback path. */}
      {hasNextPage && !isFetchingNextPage && !isFetchNextPageError && items.length > 0 && (
        <Button variant="ghost" size="sm" className="self-center" onClick={() => fetchNextPage()}>
          Load more
        </Button>
      )}
      {!list.isPending && !hasNextPage && items.length > 0 && (
        <p className="text-center text-xs text-muted">
          <Badge>End of results</Badge> {items.length} shown
        </p>
      )}

      <ProductStockDialog productId={openProductId} onClose={() => setOpenProductId(null)} />
    </div>
  );
}

function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Skeleton className="size-14" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="h-3 w-1/3" />
      </div>
      <Skeleton className="h-4 w-16" />
    </div>
  );
}
