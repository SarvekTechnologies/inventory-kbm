"use client";

import { showQty, StockActionForm } from "@/frontend/components/products/stock-actions";
import { describeUnitSetup, effectiveBoxSize, sqftForStock } from "@/shared/boxes";
import { SETUP_LABEL } from "@/shared/units";
import { AlertTriangle, ArrowLeft, ArrowLeftRight, Building2, ChevronDown, Pencil, Power, PowerOff, RefreshCw, Search, Trash2, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SizeExportButton } from "@/frontend/components/excel/export-button";
import { SizePicker } from "@/frontend/components/inventory/size-picker";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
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
import { useProducts, useProductStock, type GodownStock, type ProductRow } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { useDeleteProduct, useUpdateProduct } from "@/frontend/queries/stock";
import {
  EMPTY_PRODUCT_FILTERS,
  formatQty,
  productFiltersFromParams,
  productFiltersToParams,
  sizeFromSearch,
  type ProductFilters,
} from "@/shared/catalog";
import { normalizeText } from "@/shared/inventory-upload";

interface Props {
  area: "admin" | "staff";
}

/**
 * Inventory, company first: pick a company (or search every company), then
 * products load 10 at a time with "Load more". Stock per godown loads only
 * when a product is opened. Filters live in the URL so Back and reload work.
 */
export function CompanyInventory({ area }: Props) {
  const pathname = usePathname();
  const params = useSearchParams();
  const isAdmin = area === "admin";
  const filters = useMemo(() => productFiltersFromParams(new URLSearchParams(params.toString()), isAdmin), [params, isAdmin]);

  // Filters change the URL without a server round trip (the list is fetched in the browser).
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
    filters.companyId || filters.q.trim() || filters.sizeIds.length || filters.lowOnly || filters.unit || filters.status === "inactive",
  );
  return showProducts ? (
    <ProductList area={area} filters={filters} setFilters={setFilters} />
  ) : (
    <CompanyPicker
      onPick={(companyId) => setFilters({ ...EMPTY_PRODUCT_FILTERS, companyId }, true)}
      onSearchAll={(q, sizeId) => setFilters({ ...EMPTY_PRODUCT_FILTERS, ...(sizeId ? { sizeIds: [sizeId] } : { q }) }, true)}
    />
  );
}

// ── Step 1: choose a company ─────────────────────────────────────────────

function CompanyPicker({ onPick, onSearchAll }: { onPick: (id: string) => void; onSearchAll: (q: string, sizeId?: string) => void }) {
  const companies = useMasterList("companies");
  const sizes = useMasterList("sizes");
  const [find, setFind] = useState("");
  const [code, setCode] = useState("");
  const list = (companies.data ?? []).filter((c) => c.status === "active" && normalizeText(c.name).includes(normalizeText(find)));

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold">Inventory</h1>
        <p className="text-muted">Choose a company to see its tiles.</p>
      </header>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          // A size such as "2x2" searches that size; anything else is a tile code.
          if (code.trim()) onSearchAll(code.trim(), sizeFromSearch(code, sizes.data ?? [])?.id);
        }}
      >
        <label htmlFor="search-all" className="sr-only">
          Find a tile code or size in every company
        </label>
        <Input id="search-all" className="h-12 text-base" placeholder="Find a tile code or size (e.g. 2x2) in every company" value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit" size="lg" disabled={!code.trim()}>
          <Search className="size-5" aria-hidden /> Find
        </Button>
      </form>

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

// ── Step 2: that company's products ──────────────────────────────────────

function ProductList({ area, filters, setFilters }: { area: Props["area"]; filters: ProductFilters; setFilters: (f: ProductFilters, push?: boolean) => void }) {
  const companies = useMasterList("companies");
  const sizes = useMasterList("sizes");
  const activeSizes = useMemo(
    () => (sizes.data ?? []).filter((s) => s.status === "active" || filters.sizeIds.includes(s.id)),
    [sizes.data, filters.sizeIds],
  );
  const company = companies.data?.find((c) => c.id === filters.companyId);

  // Debounced search box; adopts outside changes (Back, Clear) during render.
  const [q, setQ] = useState(filters.q);
  const [seenQ, setSeenQ] = useState(filters.q);
  if (seenQ !== filters.q) {
    setSeenQ(filters.q);
    setQ(filters.q);
  }
  const debouncedQ = useDebouncedValue(q, 300);
  useEffect(() => {
    if (debouncedQ === q && debouncedQ !== filters.q) setFilters({ ...filters, q: debouncedQ });
    // Only react to the settled text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const products = useProducts(filters);
  const rows = products.data?.pages.flatMap((p) => p.rows) ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  // Typing a size (e.g. "2x2") in the tile-code box offers the size filter instead.
  const typedSize = sizeFromSearch(q, activeSizes);
  const pickTypedSize = () => {
    if (!typedSize) return;
    const ids = filters.sizeIds.includes(typedSize.id) ? filters.sizeIds : [...filters.sizeIds, typedSize.id];
    setQ("");
    setFilters({ ...filters, q: "", sizeIds: activeSizes.filter((s) => ids.includes(s.id)).map((s) => s.id) });
  };
  const grouped = filters.sizeIds.length > 1;
  const filtered = Boolean(filters.sizeIds.length || filters.unit || filters.lowOnly || filters.q.trim() || filters.status === "inactive");

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="lg" onClick={() => setFilters(EMPTY_PRODUCT_FILTERS, true)} aria-label="Back to companies">
          <ArrowLeft className="size-5" aria-hidden /> Companies
        </Button>
        <h1 className="min-w-0 flex-1 text-2xl font-semibold break-words">{filters.companyId ? (company?.name ?? "Company") : "All companies"}</h1>
        {area === "admin" && (
          <SizeExportButton
            variant="outline"
            sizeIds={filters.sizeIds}
            sizeLabels={activeSizes.filter((s) => filters.sizeIds.includes(s.id)).map((s) => s.label)}
            companyId={filters.companyId}
          >
            {filters.sizeIds.length > 0 ? "Size Excel" : "Excel by size"}
          </SizeExportButton>
        )}
      </header>

      <Card className="flex flex-col gap-3 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Search tile code"
            className="h-12 pl-10 text-base"
            placeholder="Search tile code"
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
            <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-control p-2 text-muted hover:bg-surface-muted">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        {typedSize && (
          <Button variant="outline" size="sm" className="self-start" onClick={pickTypedSize}>
            <Search className="size-4" aria-hidden /> Show size {typedSize.label}
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <SizePicker sizes={activeSizes} value={filters.sizeIds} onChange={(sizeIds) => setFilters({ ...filters, sizeIds })} />
          <Select aria-label="Unit" className="h-11" value={filters.unit} onChange={(e) => setFilters({ ...filters, unit: e.target.value as ProductFilters["unit"] })}>
            <option value="">All units</option>
            {(["box_piece", "box", "piece", "bag"] as const).map((u) => (
              <option key={u} value={u}>
                {SETUP_LABEL[u]}
              </option>
            ))}
          </Select>
          <label className="flex h-11 cursor-pointer items-center gap-2 rounded-control border border-border px-3 text-sm">
            <input type="checkbox" className="size-5" checked={filters.lowOnly} onChange={(e) => setFilters({ ...filters, lowOnly: e.target.checked })} />
            Low stock only
          </label>
          {area === "admin" ? (
            <Select aria-label="Status" className="h-11" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value as ProductFilters["status"] })}>
              <option value="active">Active (In use)</option>
              <option value="inactive">Deactivated (Hidden)</option>
            </Select>
          ) : (
            <span />
          )}
        </div>
        {filtered && (
          <Button variant="ghost" size="sm" className="self-start" onClick={() => setFilters({ ...EMPTY_PRODUCT_FILTERS, companyId: filters.companyId })}>
            <X className="size-4" aria-hidden /> Clear filters
          </Button>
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
          {filtered ? "No tiles match these filters." : "No tiles for this company yet."}
          {area === "admin" && !filtered && (
            <>
              {" "}
              <Link href="/admin/inventory/add" className="font-medium text-primary underline">
                Add products & stock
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
                  <ProductItem key={p.id} product={p} area={area} showCompany={!filters.companyId} open={openId === p.id} onToggle={() => setOpenId(openId === p.id ? null : p.id)} />
                ))}
              </ul>
            </section>
          ))}
          <div className="flex flex-col items-center gap-2 py-2">
            <p className="text-sm text-muted" aria-live="polite">
              Showing {rows.length} {rows.length === 1 ? "tile" : "tiles"}
              {products.hasNextPage ? "" : " — that's all"}
            </p>
            {products.hasNextPage && (
              <Button variant="outline" size="lg" className="w-full sm:w-auto" loading={products.isFetchingNextPage} onClick={() => void products.fetchNextPage()}>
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

/** Rows come grouped by size already (one size at a time); split them into runs. */
function groupBySize(rows: ProductRow[]): { sizeLabel: string; rows: ProductRow[] }[] {
  const groups: { sizeId: string; sizeLabel: string; rows: ProductRow[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last && last.sizeId === r.sizeId) last.rows.push(r);
    else groups.push({ sizeId: r.sizeId, sizeLabel: r.sizeLabel, rows: [r] });
  }
  return groups;
}

function ProductItem({ product: p, area, showCompany, open, onToggle }: { product: ProductRow; area: Props["area"]; showCompany: boolean; open: boolean; onToggle: () => void }) {
  return (
    <li>
      <Card className={cn("overflow-hidden", open && "border-primary")}>
        <div className="flex items-center gap-1 pl-3 hover:bg-surface-muted">
          <ProductThumb src={productImageUrl(p.imagePath)} alt="" zoomSrc={productImageUrl(p.imagePath, "full")} zoomCaption={p.tileCode} />
          <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left focus-visible:outline-2 focus-visible:outline-ring">
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-semibold">{p.tileCode}</p>
              <p className="truncate text-sm text-muted">
                {showCompany ? `${p.companyName} · ` : ""}
                {p.sizeLabel}
                {p.categoryName ? ` · ${p.categoryName}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="text-base font-semibold tabular-nums">{showQty(p.totalQty, p)}</span>
              {p.unit === "piece" && p.piecesPerBox ? <span className="text-xs text-muted tabular-nums">{formatQty(p.totalQty, "piece")}</span> : null}
              {p.displayTotal > 0 && <span className="text-xs text-muted tabular-nums">+ {showQty(p.displayTotal, p)} on display</span>}
              {p.damagedTotal > 0 && <span className="text-xs font-medium text-danger tabular-nums">{showQty(p.damagedTotal, p)} damaged</span>}
              {p.isLowStock && (
                <Badge tone="warning">
                  <AlertTriangle className="size-3" aria-hidden /> Low stock
                </Badge>
              )}
            </div>
            <ChevronDown className={cn("size-5 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
          </button>
        </div>
        {open && <ProductDetails product={p} area={area} />}
      </Card>
    </li>
  );
}

function ProductDetails({ product: p, area }: { product: ProductRow; area: Props["area"] }) {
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
    <div className="flex flex-col gap-3 border-t border-border bg-surface-muted/40 p-4">
      <h3 className="text-sm font-semibold text-muted">Stock in each godown</h3>
      {stock.isPending ? (
        <Skeleton className="h-10" />
      ) : stock.isError ? (
        <ErrorBox message={stock.error.message} onRetry={() => void stock.refetch()} />
      ) : withStock.length === 0 ? (
        <p className="text-muted">No stock in any godown.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
          {withStock.map((s) => (
            <li key={s.godownId} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2.5">
              <span>{s.godownName}</span>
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
