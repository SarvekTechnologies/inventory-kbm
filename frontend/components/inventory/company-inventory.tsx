"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  ChevronDown,
  Pencil,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FilteredInventoryExportButtons, SizeExportButton } from "@/frontend/components/excel/export-button";
import { SizePicker } from "@/frontend/components/inventory/size-picker";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { showQty, StockActionForm } from "@/frontend/components/products/stock-actions";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import { cn } from "@/frontend/lib/cn";
import { useProductStock, useSearchInventory, type GodownStock, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { useDeleteProduct, useUpdateProduct } from "@/frontend/queries/stock";
import { describeUnitSetup, effectiveBoxSize, sqftForStock } from "@/shared/boxes";
import {
  EMPTY_PRODUCT_FILTERS,
  formatNumber,
  formatQty,
  productFiltersFromParams,
  productFiltersToParams,
  sizeFromSearch,
  type ProductFilters,
} from "@/shared/catalog";
import { normalizeText } from "@/shared/inventory-upload";
import { SETUP_LABEL } from "@/shared/units";

const LazyProductActivityPanel = dynamic(
  () => import("@/frontend/components/products/product-activity-panel").then((m) => m.ProductActivityPanel),
  { loading: () => <Skeleton className="h-36" />, ssr: false },
);

interface Props {
  area: "admin" | "staff";
}

/**
 * Inventory with server-side search, multi-filter (company, godown, size, unit,
 * available quantity, box limits, low stock), and lazy pagination / infinite scroll.
 * Stock per godown and received/sold history load only when a product is opened.
 */
export function CompanyInventory({ area }: Props) {
  const pathname = usePathname();
  const params = useSearchParams();
  const isAdmin = area === "admin";
  const filters = useMemo(() => productFiltersFromParams(new URLSearchParams(params.toString()), isAdmin), [params, isAdmin]);

  const setFilters = useCallback(
    (next: ProductFilters, push = false) => {
      const qs = productFiltersToParams(next).toString();
      const url = qs ? `${pathname}?${qs}` : pathname;
      if (push) window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    },
    [pathname],
  );

  const showProducts = Boolean(
    filters.companyId ||
      filters.godownId ||
      filters.q.trim() ||
      filters.sizeIds.length ||
      filters.lowOnly ||
      filters.unit ||
      filters.maxBoxes !== null ||
      filters.minQty !== null ||
      filters.maxQty !== null ||
      filters.stockState ||
      filters.status === "inactive",
  );

  return showProducts ? (
    <ProductList area={area} filters={filters} setFilters={setFilters} />
  ) : (
    <CompanyPicker
      area={area}
      onPick={(companyId) => setFilters({ ...EMPTY_PRODUCT_FILTERS, companyId }, true)}
      onPickGodown={(godownId) => setFilters({ ...EMPTY_PRODUCT_FILTERS, godownId }, true)}
      onPickLow={() => setFilters({ ...EMPTY_PRODUCT_FILTERS, lowOnly: true }, true)}
      onSearchAll={(q, sizeId) => setFilters({ ...EMPTY_PRODUCT_FILTERS, ...(sizeId ? { sizeIds: [sizeId] } : { q }) }, true)}
    />
  );
}

// ── Step 1: choose a company or godown ───────────────────────────────────

function CompanyPicker({
  area,
  onPick,
  onPickGodown,
  onPickLow,
  onSearchAll,
}: {
  area: Props["area"];
  onPick: (id: string) => void;
  onPickGodown: (id: string) => void;
  onPickLow: () => void;
  onSearchAll: (q: string, sizeId?: string) => void;
}) {
  const companies = useMasterList("companies");
  const sizes = useMasterList("sizes");
  const godowns = useMasterList("godowns");
  const [find, setFind] = useState("");
  const [code, setCode] = useState("");
  const list = useMemo(
    () => (companies.data ?? []).filter((c) => c.status === "active" && normalizeText(c.name).includes(normalizeText(find))),
    [companies.data, find],
  );
  const activeGodowns = useMemo(() => (godowns.data ?? []).filter((g) => g.status === "active"), [godowns.data]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Inventory</h1>
          <p className="text-muted">Choose a company or godown, or search across every tile.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onPickLow}>
            <AlertTriangle className="size-4 text-warning" aria-hidden /> Low stock tiles
          </Button>
          {area === "admin" && (
            <Link
              href="/admin/reports?view=godown"
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
            >
              <Warehouse className="size-4 text-primary" aria-hidden /> Godown report
            </Link>
          )}
        </div>
      </header>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) onSearchAll(code.trim(), sizeFromSearch(code, sizes.data ?? [])?.id);
        }}
      >
        <label htmlFor="search-all" className="sr-only">
          Find a tile code, company, size, or godown
        </label>
        <Input
          id="search-all"
          className="h-12 text-base"
          placeholder="Search tile code, company, size (e.g. 2x2), or godown"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" size="lg" disabled={!code.trim()}>
          <Search className="size-5" aria-hidden /> Find
        </Button>
      </form>

      {activeGodowns.length > 0 && (
        <section aria-labelledby="godowns-heading" className="flex flex-col gap-2.5">
          <h2 id="godowns-heading" className="text-base font-semibold">
            Browse by Godown
          </h2>
          <div className="flex flex-wrap gap-2">
            {activeGodowns.map((g) => (
              <Button key={g.id} variant="outline" size="md" onClick={() => onPickGodown(g.id)}>
                <Warehouse className="size-4 text-primary" aria-hidden /> {g.name}
              </Button>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="companies-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="companies-heading" className="text-lg font-semibold">
            Companies
          </h2>
          {(companies.data?.length ?? 0) > 8 && (
            <Input aria-label="Filter companies" className="h-11 max-w-xs" placeholder="Type a company name" value={find} onChange={(e) => setFind(e.target.value)} />
          )}
        </div>
        {companies.isPending ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-20" />
            ))}
          </div>
        ) : companies.isError ? (
          <ErrorBox message={companies.error.message} onRetry={() => void companies.refetch()} />
        ) : list.length === 0 ? (
          <p className="rounded-card border border-dashed border-border p-6 text-center text-muted">
            {companies.data?.length ? "No company matches that name." : "No companies yet. An admin adds them under Companies."}
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onPick(c.id)}
                  className="flex min-h-20 w-full items-center gap-3 rounded-card border border-border bg-surface p-4 text-left text-lg font-medium shadow-xs transition-colors hover:border-primary hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Building2 className="size-6 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 break-words">{c.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ── Step 2: server-side filtered & paginated product list ────────────────

function ProductList({
  area,
  filters,
  setFilters,
}: {
  area: Props["area"];
  filters: ProductFilters;
  setFilters: (f: ProductFilters, push?: boolean) => void;
}) {
  const companies = useMasterList("companies");
  const sizes = useMasterList("sizes");
  const godowns = useMasterList("godowns");
  const activeCompanies = useMemo(
    () => (companies.data ?? []).filter((c) => c.status === "active" || c.id === filters.companyId),
    [companies.data, filters.companyId],
  );
  const activeSizes = useMemo(
    () => (sizes.data ?? []).filter((s) => s.status === "active" || filters.sizeIds.includes(s.id)),
    [sizes.data, filters.sizeIds],
  );
  const activeGodowns = useMemo(
    () => (godowns.data ?? []).filter((g) => g.status === "active" || g.id === filters.godownId),
    [godowns.data, filters.godownId],
  );

  const company = activeCompanies.find((c) => c.id === filters.companyId);
  const godown = activeGodowns.find((g) => g.id === filters.godownId);

  const [q, setQ] = useState(filters.q);
  const [seenQ, setSeenQ] = useState(filters.q);
  if (seenQ !== filters.q) {
    setSeenQ(filters.q);
    setQ(filters.q);
  }
  const debouncedQ = useDebouncedValue(q, 300);
  useEffect(() => {
    if (debouncedQ === q && debouncedQ !== filters.q) setFilters({ ...filters, q: debouncedQ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const [showQtyFilters, setShowQtyFilters] = useState(
    Boolean(filters.maxBoxes !== null || filters.minQty !== null || filters.maxQty !== null || filters.stockState),
  );
  const [maxBoxesText, setMaxBoxesText] = useState(filters.maxBoxes === null ? "" : String(filters.maxBoxes));
  const [minQtyText, setMinQtyText] = useState(filters.minQty === null ? "" : String(filters.minQty));
  const [maxQtyText, setMaxQtyText] = useState(filters.maxQty === null ? "" : String(filters.maxQty));

  const [seenFilterNums, setSeenFilterNums] = useState({ maxBoxes: filters.maxBoxes, minQty: filters.minQty, maxQty: filters.maxQty });
  if (
    seenFilterNums.maxBoxes !== filters.maxBoxes ||
    seenFilterNums.minQty !== filters.minQty ||
    seenFilterNums.maxQty !== filters.maxQty
  ) {
    setSeenFilterNums({ maxBoxes: filters.maxBoxes, minQty: filters.minQty, maxQty: filters.maxQty });
    setMaxBoxesText(filters.maxBoxes === null ? "" : String(filters.maxBoxes));
    setMinQtyText(filters.minQty === null ? "" : String(filters.minQty));
    setMaxQtyText(filters.maxQty === null ? "" : String(filters.maxQty));
  }

  const debouncedMaxBoxes = useDebouncedValue(maxBoxesText, 300);
  const debouncedMinQty = useDebouncedValue(minQtyText, 300);
  const debouncedMaxQty = useDebouncedValue(maxQtyText, 300);

  useEffect(() => {
    const parseOpt = (s: string) => {
      if (!s.trim()) return null;
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const nextMaxBoxes = parseOpt(debouncedMaxBoxes);
    const nextMinQty = parseOpt(debouncedMinQty);
    const nextMaxQty = parseOpt(debouncedMaxQty);
    if (nextMaxBoxes !== filters.maxBoxes || nextMinQty !== filters.minQty || nextMaxQty !== filters.maxQty) {
      setFilters({ ...filters, maxBoxes: nextMaxBoxes, minQty: nextMinQty, maxQty: nextMaxQty });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedMaxBoxes, debouncedMinQty, debouncedMaxQty]);

  const products = useSearchInventory(filters);
  const rows = useMemo(() => products.data?.pages.flatMap((p) => p.rows) ?? [], [products.data]);
  const totalCount = products.data?.pages[0]?.totalCount ?? 0;

  const [openId, setOpenId] = useState<string | null>(null);
  const toggleItem = useCallback((id: string) => {
    setOpenId((prev) => (prev === id ? null : id));
  }, []);

  const typedSize = sizeFromSearch(q, activeSizes);
  const pickTypedSize = () => {
    if (!typedSize) return;
    const ids = filters.sizeIds.includes(typedSize.id) ? filters.sizeIds : [...filters.sizeIds, typedSize.id];
    setQ("");
    setFilters({ ...filters, q: "", sizeIds: activeSizes.filter((s) => ids.includes(s.id)).map((s) => s.id) });
  };

  const grouped = filters.sizeIds.length > 1;
  const filtered = Boolean(
    filters.sizeIds.length ||
      filters.godownId ||
      filters.unit ||
      filters.lowOnly ||
      filters.q.trim() ||
      filters.maxBoxes !== null ||
      filters.minQty !== null ||
      filters.maxQty !== null ||
      filters.stockState ||
      filters.status === "inactive",
  );

  // Automatic infinite scrolling when the user nears the bottom.
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = products;
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasNextPage || isFetchingNextPage || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void fetchNextPage();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const headingParts = [company?.name ?? (filters.companyId ? "Company" : "All companies"), godown ? `in ${godown.name}` : null].filter(Boolean);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="lg" onClick={() => setFilters(EMPTY_PRODUCT_FILTERS, true)} aria-label="Back to companies">
          <ArrowLeft className="size-5" aria-hidden /> Start
        </Button>
        <h1 className="min-w-0 flex-1 text-2xl font-semibold break-words">{headingParts.join(" · ")}</h1>
        {area === "admin" && (
          <div className="flex flex-wrap items-center gap-2">
            <SizeExportButton
              variant="outline"
              size="md"
              filters={filters}
              sizeLabels={activeSizes.filter((s) => filters.sizeIds.includes(s.id)).map((s) => s.label)}
              godownName={godown?.name}
            >
              {filters.sizeIds.length > 0 ? "Size Excel" : "Excel by size"}
            </SizeExportButton>
            <FilteredInventoryExportButtons filters={filters} godownName={godown?.name} />
          </div>
        )}
      </header>

      <Card className="flex flex-col gap-3 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search tile code, company, size, or godown"
            className="h-12 pl-10 text-base"
            placeholder="Search tile code, company, size, or godown"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && typedSize) {
                e.preventDefault();
                pickTypedSize();
              }
            }}
          />
          {q && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQ("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-control p-2 text-muted hover:bg-surface-muted"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        {typedSize && (
          <Button variant="outline" size="sm" className="self-start" onClick={pickTypedSize}>
            <Search className="size-4" aria-hidden /> Show size {typedSize.label}
          </Button>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            aria-label="Company"
            className="h-11"
            value={filters.companyId}
            onChange={(e) => setFilters({ ...filters, companyId: e.target.value })}
          >
            <option value="">All companies</option>
            {activeCompanies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Godown"
            className="h-11"
            value={filters.godownId}
            onChange={(e) => setFilters({ ...filters, godownId: e.target.value })}
          >
            <option value="">All godowns (combined)</option>
            {activeGodowns.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
          <SizePicker sizes={activeSizes} value={filters.sizeIds} onChange={(sizeIds) => setFilters({ ...filters, sizeIds })} />
          <Select
            aria-label="Unit"
            className="h-11"
            value={filters.unit}
            onChange={(e) => setFilters({ ...filters, unit: e.target.value as ProductFilters["unit"] })}
          >
            <option value="">All units</option>
            {(["box_piece", "box", "piece", "bag"] as const).map((u) => (
              <option key={u} value={u}>
                {SETUP_LABEL[u]}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-control border border-border px-3 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={filters.lowOnly}
              onChange={(e) => setFilters({ ...filters, lowOnly: e.target.checked })}
            />
            Low stock only
          </label>
          {area === "admin" && (
            <Select
              aria-label="Status"
              className="h-10 w-auto text-sm"
              value={filters.status}
              onChange={(e) => setFilters({ ...filters, status: e.target.value as ProductFilters["status"] })}
            >
              <option value="active">Active (In use)</option>
              <option value="inactive">Deactivated (Hidden)</option>
            </Select>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-10 gap-1.5"
            aria-expanded={showQtyFilters}
            onClick={() => setShowQtyFilters((v) => !v)}
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            Quantity &amp; box filters
          </Button>
          {filtered && (
            <Button
              variant="ghost"
              size="sm"
              className="h-10"
              onClick={() => setFilters({ ...EMPTY_PRODUCT_FILTERS, companyId: filters.companyId })}
            >
              <X className="size-4" aria-hidden /> Clear filters
            </Button>
          )}
        </div>

        {showQtyFilters && (
          <div className="grid grid-cols-1 gap-2 rounded-control border border-border bg-surface-muted/30 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-muted" htmlFor="inv-stock-state">
                Availability
              </label>
              <Select
                id="inv-stock-state"
                className="h-10 text-sm"
                value={filters.stockState}
                onChange={(e) => setFilters({ ...filters, stockState: e.target.value as ProductFilters["stockState"] })}
              >
                <option value="">Any quantity</option>
                <option value="in_stock">In stock (&gt; 0)</option>
                <option value="out_of_stock">Out of stock (0)</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted" htmlFor="inv-max-boxes">
                Max boxes (≤)
              </label>
              <Input
                id="inv-max-boxes"
                type="number"
                min={0}
                step="1"
                className="h-10 text-sm"
                placeholder="e.g. 40 or 60"
                value={maxBoxesText}
                onChange={(e) => setMaxBoxesText(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted" htmlFor="inv-min-qty">
                Min available qty
              </label>
              <Input
                id="inv-min-qty"
                type="number"
                min={0}
                className="h-10 text-sm"
                placeholder="Min qty"
                value={minQtyText}
                onChange={(e) => setMinQtyText(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted" htmlFor="inv-max-qty">
                Max available qty
              </label>
              <Input
                id="inv-max-qty"
                type="number"
                min={0}
                className="h-10 text-sm"
                placeholder="Max qty"
                value={maxQtyText}
                onChange={(e) => setMaxQtyText(e.target.value)}
              />
            </div>
          </div>
        )}
      </Card>

      {products.isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : products.isError ? (
        <ErrorBox message={products.error.message} onRetry={() => void products.refetch()} />
      ) : rows.length === 0 ? (
        <p className="rounded-card border border-dashed border-border p-8 text-center text-muted">
          {filtered ? "No tiles match these filters." : "No tiles yet."}
          {area === "admin" && !filtered && (
            <>
              {" "}
              <Link href="/admin/inventory/add" className="font-medium text-primary underline">
                Add products &amp; stock
              </Link>
            </>
          )}
        </p>
      ) : (
        <>
          {(grouped ? groupBySize(rows) : [{ sizeLabel: "", rows }]).map((g, i) => (
            <section key={`${g.sizeLabel}-${i}`} className="flex flex-col gap-2">
              {grouped && <h2 className="pt-1 text-sm font-semibold text-muted">Size {g.sizeLabel}</h2>}
              <ul className="flex flex-col gap-2" aria-label={grouped ? `Tiles of size ${g.sizeLabel}` : "Tiles"}>
                {g.rows.map((p) => (
                  <ProductItem
                    key={p.id}
                    product={p}
                    area={area}
                    showCompany={!filters.companyId}
                    godownId={filters.godownId}
                    godownName={godown?.name}
                    open={openId === p.id}
                    onToggle={toggleItem}
                  />
                ))}
              </ul>
            </section>
          ))}
          <div ref={sentinelRef} className="flex flex-col items-center gap-2 py-2">
            <p className="text-sm text-muted" aria-live="polite">
              Showing {formatNumber(rows.length)} of {formatNumber(totalCount)} {totalCount === 1 ? "tile" : "tiles"}
              {products.hasNextPage ? "" : " — all loaded"}
            </p>
            {products.hasNextPage && (
              <Button
                variant="outline"
                size="lg"
                className="w-full sm:w-auto"
                loading={products.isFetchingNextPage}
                onClick={() => void products.fetchNextPage()}
              >
                Load more
              </Button>
            )}
            {products.isFetchNextPageError && <p className="text-sm text-danger">Could not load more. Try again.</p>}
          </div>
        </>
      )}
    </div>
  );
}

function groupBySize(rows: ProductRow[]): { sizeLabel: string; rows: ProductRow[] }[] {
  const groups: { sizeId: string; sizeLabel: string; rows: ProductRow[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last && last.sizeId === r.sizeId) last.rows.push(r);
    else groups.push({ sizeId: r.sizeId, sizeLabel: r.sizeLabel, rows: [r] });
  }
  return groups;
}

const ProductItem = memo(function ProductItem({
  product: p,
  area,
  showCompany,
  godownId,
  godownName,
  open,
  onToggle,
}: {
  product: ProductRow;
  area: Props["area"];
  showCompany: boolean;
  godownId: string;
  godownName?: string;
  open: boolean;
  onToggle: (id: string) => void;
}) {
  const effectiveQty = godownId && p.godownQty !== undefined && p.godownQty !== null ? p.godownQty : p.totalQty;
  const effectiveDamaged =
    godownId && p.godownDamagedQty !== undefined && p.godownDamagedQty !== null ? p.godownDamagedQty : p.damagedTotal;

  return (
    <li>
      <Card className={cn("overflow-hidden", open && "border-primary")}>
        <div className="flex items-start gap-2.5 pl-3 pr-2 py-2.5 hover:bg-surface-muted sm:items-center sm:py-1">
          <ProductThumb
            src={productImageUrl(p.imagePath)}
            alt=""
            zoomSrc={productImageUrl(p.imagePath, "full")}
            zoomCaption={p.tileCode}
            className="mt-0.5 shrink-0 sm:mt-0"
          />
          <button
            type="button"
            onClick={() => onToggle(p.id)}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control p-1 text-left focus-visible:outline-2 focus-visible:outline-ring sm:gap-3 sm:p-3"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0 flex-1">
                <p className="break-words text-base leading-snug font-semibold text-foreground sm:text-lg">{p.tileCode}</p>
                <p className="text-xs text-muted sm:text-sm">
                  {showCompany ? `${p.companyName} · ` : ""}
                  {p.sizeLabel}
                  {p.categoryName ? ` · ${p.categoryName}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:shrink-0 sm:flex-col sm:items-end sm:gap-1">
                <span className="text-sm font-semibold text-foreground tabular-nums sm:text-base">
                  {showQty(effectiveQty, p)}
                  {godownName ? <span className="ml-1 text-xs font-normal text-muted">in {godownName}</span> : null}
                </span>
                {p.unit === "piece" && p.piecesPerBox ? (
                  <span className="text-xs text-muted tabular-nums">{formatQty(effectiveQty, "piece")}</span>
                ) : null}
                {godownId && p.totalQty !== effectiveQty && (
                  <span className="text-xs text-muted tabular-nums">All godowns: {showQty(p.totalQty, p)}</span>
                )}
                {!godownId && p.displayTotal > 0 && (
                  <span className="text-xs text-muted tabular-nums">+ {showQty(p.displayTotal, p)} on display</span>
                )}
                {effectiveDamaged > 0 && (
                  <span className="text-xs font-medium text-danger tabular-nums">{showQty(effectiveDamaged, p)} damaged</span>
                )}
                {p.isLowStock && (
                  <Badge tone="warning">
                    <AlertTriangle className="size-3" aria-hidden /> Low stock
                  </Badge>
                )}
              </div>
            </div>
            <ChevronDown className={cn("size-5 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
          </button>
        </div>
        {open && <ProductDetails product={p} area={area} activeGodownId={godownId} />}
      </Card>
    </li>
  );
});

function ProductDetails({
  product: p,
  area,
  activeGodownId,
}: {
  product: ProductRow;
  area: Props["area"];
  activeGodownId: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const stock = useProductStock(p.id);
  const update = useUpdateProduct();
  const del = useDeleteProduct();
  const [moveOpen, setMoveOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const withStock = stock.data?.filter((s) => s.qty !== 0 || s.damagedQty !== 0) ?? [];

  async function toggleActive(next: boolean) {
    try {
      await update.mutateAsync({ id: p.id, patch: { active: next } });
      setDeactivateOpen(false);
      toast.success(next ? `${p.tileCode} reactivated.` : `${p.tileCode} deactivated.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update tile status.");
    }
  }

  async function runDelete() {
    try {
      await del.mutateAsync(p.id);
      setDeleteOpen(false);
      toast.success(`${p.tileCode} permanently deleted from database.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete tile.");
    }
  }

  return (
    <div className="flex flex-col gap-4 border-t border-border bg-surface-muted/40 p-4">
      <div>
        <h3 className="mb-2 text-sm font-semibold text-muted">Stock in each godown</h3>
        {stock.isPending ? (
          <Skeleton className="h-10" />
        ) : stock.isError ? (
          <ErrorBox message={stock.error.message} onRetry={() => void stock.refetch()} />
        ) : withStock.length === 0 ? (
          <p className="text-muted">No stock in any godown.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
            {withStock.map((s) => (
              <li
                key={s.godownId}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-x-3 px-3 py-2.5",
                  activeGodownId === s.godownId && "bg-info-soft/25",
                )}
              >
                <span className="font-medium">{s.godownName}</span>
                <span className="font-semibold tabular-nums">{showQty(s.qty, p)}</span>
                {s.displayQty > 0 && (
                  <span className="w-full text-sm text-muted">
                    {showQty(s.displayQty, p)} on display · {showQty(s.qty - s.displayQty, p)} free for slips
                  </span>
                )}
                {s.damagedQty > 0 && <span className="w-full text-sm font-medium text-danger">Damaged (kept apart): {showQty(s.damagedQty, p)}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-sm text-muted">
        {describeUnitSetup({ ...p, sqftPerBox: p.unit === "piece" ? effectiveBoxSize(p, p.sizeLabel).sqftPerBox : p.sqftPerBox })}
        {(() => {
          const sq = sqftForStock(p.totalQty, p.unit === "piece" ? { ...effectiveBoxSize(p, p.sizeLabel), unit: p.unit } : p);
          return sq !== null ? ` · ${formatQty(sq, "sqft")} in godowns` : "";
        })()}
        {p.displayTotal > 0 ? ` · ${showQty(p.displayTotal, p)} on display` : ""}
        {p.damagedTotal > 0 ? ` · ${showQty(p.damagedTotal, p)} damaged` : ""}
        {p.displayTotal > 0 || p.damagedTotal > 0 ? ` · total ${showQty(p.totalQty + p.displayTotal + p.damagedTotal, p)}` : ""}
        {` · Low-stock alert at ${formatQty(p.lowStockThreshold, p.unit)}`}
      </p>

      {area === "admin" && <LazyProductActivityPanel product={p} initialGodownId={activeGodownId} compact />}

      <div className="flex flex-wrap gap-2">
        {area === "admin" ? (
          <>
            <Button size="lg" variant="outline" onClick={() => router.push(`/admin/products/${p.id}`)}>
              <Pencil className="size-4" aria-hidden /> Open product
            </Button>
            <Button size="lg" variant="outline" onClick={() => setMoveOpen(true)}>
              <ArrowLeftRight className="size-4" aria-hidden /> Move
            </Button>
            {p.active ? (
              <Button size="lg" variant="outline" onClick={() => setDeactivateOpen(true)}>
                <PowerOff className="size-4" aria-hidden /> Deactivate
              </Button>
            ) : (
              <Button size="lg" variant="outline" loading={update.isPending} onClick={() => void toggleActive(true)}>
                <Power className="size-4" aria-hidden /> Reactivate
              </Button>
            )}
            <Button size="lg" variant="outline" className="text-danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="size-4" aria-hidden /> Delete permanently
            </Button>
          </>
        ) : (
          <Button size="lg" variant="outline" onClick={() => router.push(`/staff/slips/new?product=${p.id}`)}>
            Add to a new slip
          </Button>
        )}
      </div>

      {area === "admin" && (
        <>
          <MoveTileDialog open={moveOpen} onClose={() => setMoveOpen(false)} product={p} stock={stock.data ?? []} />
          <Dialog
            open={deactivateOpen}
            onClose={() => setDeactivateOpen(false)}
            dismissible={!update.isPending}
            title={`Deactivate ${p.tileCode}?`}
            description="It will be hidden from staff and new slips. Its stock and history stay intact, and you can reactivate it anytime under 'Deactivated (Hidden)'."
            footer={
              <>
                <Button variant="outline" onClick={() => setDeactivateOpen(false)} disabled={update.isPending}>
                  Cancel
                </Button>
                <Button variant="danger" loading={update.isPending} onClick={() => void toggleActive(false)}>
                  Deactivate tile
                </Button>
              </>
            }
          />
          <Dialog
            open={deleteOpen}
            onClose={() => setDeleteOpen(false)}
            dismissible={!del.isPending}
            title={`Permanently delete ${p.tileCode}?`}
            description={
              p.totalQty + p.displayTotal + p.damagedTotal > 0
                ? `This permanently deletes ${p.tileCode}, its current stock (${showQty(p.totalQty, p)}), photos, and any slip lines/history pointing to it from the database. If you only want to hide it, click Deactivate instead.`
                : `This permanently deletes ${p.tileCode}, its photos, and any slip lines/history pointing to it from the database. This cannot be undone.`
            }
            footer={
              <>
                <Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={del.isPending}>
                  Cancel
                </Button>
                <Button variant="danger" loading={del.isPending} onClick={() => void runDelete()}>
                  Delete from database
                </Button>
              </>
            }
          />
        </>
      )}
    </div>
  );
}

function MoveTileDialog({
  open,
  onClose,
  product: p,
  stock,
}: {
  open: boolean;
  onClose: () => void;
  product: ProductRow;
  stock: GodownStock[];
}) {
  const toast = useToast();
  const update = useUpdateProduct();
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active" || c.id === p.companyId);
  const sizes = (useMasterList("sizes").data ?? []).filter((s) => s.status === "active" || s.id === p.sizeId);
  const categories = (useMasterList("categories").data ?? []).filter((c) => c.status === "active" || c.id === p.categoryId);

  const [mode, setMode] = useState<"stock" | "details">(p.totalQty > 0 ? "stock" : "details");
  const [companyId, setCompanyId] = useState(p.companyId);
  const [sizeId, setSizeId] = useState(p.sizeId);
  const [categoryId, setCategoryId] = useState(p.categoryId ?? "");
  const [error, setError] = useState<string | null>(null);

  async function saveMoveDetails(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await update.mutateAsync({
        id: p.id,
        patch: { company_id: companyId, size_id: sizeId, category_id: categoryId || null },
      });
      toast.success(`${p.tileCode} moved.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move tile.");
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={`Move ${p.tileCode}`} className="max-w-xl">
      <div className="flex flex-col gap-4">
        <div role="tablist" aria-label="Move options" className="grid grid-cols-2 gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "stock"}
            onClick={() => setMode("stock")}
            className={cn(
              "h-10 rounded-control border px-3 text-sm font-medium transition-colors",
              mode === "stock" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface hover:bg-surface-muted",
            )}
          >
            Move stock (godowns)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "details"}
            onClick={() => setMode("details")}
            className={cn(
              "h-10 rounded-control border px-3 text-sm font-medium transition-colors",
              mode === "details" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface hover:bg-surface-muted",
            )}
          >
            Move company / size
          </button>
        </div>

        {mode === "stock" ? (
          p.totalQty <= 0 ? (
            <p className="rounded-control border border-dashed border-border p-4 text-sm text-muted">
              No stock in any godown to move. Use &ldquo;Move company / size&rdquo; to reassign this tile, or open the product to receive stock.
            </p>
          ) : (
            <StockActionForm key={`${p.id}-move`} product={p} stock={stock} action="transfer" onDone={onClose} />
          )
        ) : (
          <form onSubmit={saveMoveDetails} className="flex flex-col gap-4">
            <Field id={`mv-comp-${p.id}`} label="Company">
              <Select id={`mv-comp-${p.id}`} className="h-12 text-base" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id={`mv-size-${p.id}`} label="Size">
              <Select id={`mv-size-${p.id}`} className="h-12 text-base" value={sizeId} onChange={(e) => setSizeId(e.target.value)}>
                {sizes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id={`mv-cat-${p.id}`} label="Category (optional)">
              <Select id={`mv-cat-${p.id}`} className="h-12 text-base" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">None</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            {error && (
              <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-danger">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>
                Cancel
              </Button>
              <Button type="submit" loading={update.isPending}>
                Save move
              </Button>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card border border-danger/40 bg-danger-soft p-4 text-danger">
      <AlertTriangle className="size-5" aria-hidden />
      <span className="flex-1">{message}</span>
      <Button variant="outline" onClick={onRetry}>
        <RefreshCw className="size-4" aria-hidden /> Try again
      </Button>
    </div>
  );
}
