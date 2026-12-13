"use client";

import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Layers,
  Search,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { memo, useCallback, useMemo, useState } from "react";
import { UnitTotals } from "@/frontend/components/dashboard/unit-totals";
import { SizePicker } from "@/frontend/components/inventory/size-picker";
import { showQty } from "@/frontend/components/products/stock-actions";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { cn } from "@/frontend/lib/cn";
import { exportGodownAsSizeExcel, exportGodownWiseReport, type ReportExportFormat } from "@/frontend/lib/export-reports";
import { useMasterList } from "@/frontend/queries/master-data";
import {
  EMPTY_GODOWN_REPORT_FILTERS,
  useGodownInventoryReport,
  useGodownStockSummary,
  type GodownReportFilters,
  type GodownReportSort,
} from "@/frontend/queries/reports";
import { formatBoxParts } from "@/shared/boxes";
import { formatNumber, formatQty } from "@/shared/catalog";
import { compareNatural } from "@/shared/normalize";
import { SETUP_LABEL } from "@/shared/units";

const PAGE_SIZE = 25;

type BreakdownTab = "company" | "size" | "none";

export function GodownReportPanel({ initialGodownId = "" }: { initialGodownId?: string }) {
  const toast = useToast();
  const online = useOnlineStatus();
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const sizes = (useMasterList("sizes").data ?? []).filter((s) => s.status === "active");
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");

  const [filters, setFilters] = useState<GodownReportFilters>(() => ({
    ...EMPTY_GODOWN_REPORT_FILTERS,
    godownId: initialGodownId,
  }));
  const [maxBoxesText, setMaxBoxesText] = useState("");
  const [minQtyText, setMinQtyText] = useState("");
  const [maxQtyText, setMaxQtyText] = useState("");
  const [page, setPage] = useState(0);
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>("company");
  const [exporting, setExporting] = useState<{ kind: ReportExportFormat | "size"; rows: number } | null>(null);

  const debouncedQ = useDebouncedValue(filters.q, 250);
  const debouncedMaxBoxes = useDebouncedValue(maxBoxesText, 300);
  const debouncedMinQty = useDebouncedValue(minQtyText, 300);
  const debouncedMaxQty = useDebouncedValue(maxQtyText, 300);

  const queryFilters = useMemo<GodownReportFilters>(() => {
    const parseOpt = (s: string) => {
      if (!s.trim()) return null;
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    return {
      ...filters,
      q: debouncedQ,
      maxBoxes: parseOpt(debouncedMaxBoxes),
      minQty: parseOpt(debouncedMinQty),
      maxQty: parseOpt(debouncedMaxQty),
    };
  }, [filters, debouncedQ, debouncedMaxBoxes, debouncedMinQty, debouncedMaxQty]);

  const summary = useGodownStockSummary(queryFilters, true);
  const items = useGodownInventoryReport(queryFilters, page, PAGE_SIZE, true);

  function updateFilter(patch: Partial<GodownReportFilters>) {
    setPage(0);
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function resetAll() {
    setPage(0);
    setMaxBoxesText("");
    setMinQtyText("");
    setMaxQtyText("");
    setFilters(EMPTY_GODOWN_REPORT_FILTERS);
  }

  const sizeLabels = useMemo(
    () => sizes.filter((s) => queryFilters.sizeIds.includes(s.id)).map((s) => s.label),
    [sizes, queryFilters.sizeIds],
  );

  const handleExport = useCallback(
    async (kind: ReportExportFormat | "size") => {
      setExporting({ kind, rows: 0 });
      try {
        const count =
          kind === "size"
            ? await exportGodownAsSizeExcel({ ...queryFilters, sizeLabels }, (rows) => setExporting({ kind, rows }))
            : await exportGodownWiseReport(queryFilters, kind, "godown", (rows) => setExporting({ kind, rows }));
        if (count === 0) toast.info("No matching stock rows to export.");
        else toast.success(`Exported ${formatNumber(count)} rows (${kind === "size" ? "Size Excel" : kind.toUpperCase()}).`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Export failed.");
      } finally {
        setExporting(null);
      }
    },
    [queryFilters, sizeLabels, toast],
  );

  // Aggregate company and size totals across selected godowns (while also preserving per-godown rows).
  const companyGrandRows = useMemo(() => {
    const map = new Map<
      string,
      { companyId: string; companyName: string; items: number; boxes: number; loose: number; pieces: number; allPieces: number; bags: number; sqft: number }
    >();
    for (const r of summary.data?.byCompany ?? []) {
      const cur = map.get(r.companyId) ?? {
        companyId: r.companyId,
        companyName: r.companyName,
        items: 0,
        boxes: 0,
        loose: 0,
        pieces: 0,
        allPieces: 0,
        bags: 0,
        sqft: 0,
      };
      cur.items += r.itemCount;
      cur.boxes += r.totalBoxes;
      cur.loose += r.totalLoosePieces;
      cur.pieces += r.totalPieces;
      cur.allPieces += r.totalAllPieces;
      cur.bags += r.totalBags;
      cur.sqft = Math.round((cur.sqft + r.totalSqft) * 1000) / 1000;
      map.set(r.companyId, cur);
    }
    return [...map.values()].sort((a, b) => compareNatural(a.companyName, b.companyName));
  }, [summary.data?.byCompany]);

  const sizeGrandRows = useMemo(() => {
    const map = new Map<
      string,
      { sizeId: string; sizeLabel: string; items: number; boxes: number; loose: number; pieces: number; allPieces: number; bags: number; sqft: number }
    >();
    for (const r of summary.data?.bySize ?? []) {
      const cur = map.get(r.sizeId) ?? {
        sizeId: r.sizeId,
        sizeLabel: r.sizeLabel,
        items: 0,
        boxes: 0,
        loose: 0,
        pieces: 0,
        allPieces: 0,
        bags: 0,
        sqft: 0,
      };
      cur.items += r.itemCount;
      cur.boxes += r.totalBoxes;
      cur.loose += r.totalLoosePieces;
      cur.pieces += r.totalPieces;
      cur.allPieces += r.totalAllPieces;
      cur.bags += r.totalBags;
      cur.sqft = Math.round((cur.sqft + r.totalSqft) * 1000) / 1000;
      map.set(r.sizeId, cur);
    }
    return [...map.values()].sort((a, b) => compareNatural(a.sizeLabel, b.sizeLabel));
  }, [summary.data?.bySize]);

  const gt = summary.data?.grandTotal;
  const rows = items.data?.rows ?? [];
  const totalCount = items.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const hasFilters = Boolean(
    filters.godownId ||
      filters.companyId ||
      filters.sizeIds.length ||
      filters.q.trim() ||
      filters.unit ||
      filters.lowOnly ||
      filters.includeZero ||
      maxBoxesText.trim() ||
      minQtyText.trim() ||
      maxQtyText.trim(),
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Filter & Export Header */}
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Godown-wise Detailed Inventory Report</h2>
            <p className="text-sm text-muted">
              Each godown&apos;s stock is isolated — view product stock, company totals, size totals, and grand totals across godowns.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="md"
              disabled={!online || exporting !== null}
              loading={exporting?.kind === "xlsx"}
              onClick={() => void handleExport("xlsx")}
            >
              <FileSpreadsheet className="size-4" aria-hidden />
              {exporting?.kind === "xlsx" && exporting.rows > 0
                ? `${formatNumber(exporting.rows)} rows…`
                : "Download Excel (.xlsx)"}
            </Button>
            <Button
              variant="outline"
              size="md"
              disabled={!online || exporting !== null}
              loading={exporting?.kind === "size"}
              onClick={() => void handleExport("size")}
            >
              <FileSpreadsheet className="size-4" aria-hidden />
              {exporting?.kind === "size" && exporting.rows > 0
                ? `${formatNumber(exporting.rows)} rows…`
                : "Size Sheet (.xlsx)"}
            </Button>
            <Button
              variant="outline"
              size="md"
              disabled={!online || exporting !== null}
              loading={exporting?.kind === "csv"}
              onClick={() => void handleExport("csv")}
            >
              <Download className="size-4" aria-hidden />
              {exporting?.kind === "csv" && exporting.rows > 0
                ? `${formatNumber(exporting.rows)} rows…`
                : "Download CSV"}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Search tile, company, size, or godown"
              className="h-11 pl-9 text-sm"
              placeholder="Search tile code, company, size, godown..."
              value={filters.q}
              onChange={(e) => updateFilter({ q: e.target.value })}
            />
          </div>
          <Select
            aria-label="Filter by godown"
            className="h-11 text-sm"
            value={filters.godownId}
            onChange={(e) => updateFilter({ godownId: e.target.value })}
          >
            <option value="">All godowns</option>
            {godowns.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by company"
            className="h-11 text-sm"
            value={filters.companyId}
            onChange={(e) => updateFilter({ companyId: e.target.value })}
          >
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <SizePicker
            sizes={sizes}
            value={filters.sizeIds}
            onChange={(sizeIds) => updateFilter({ sizeIds })}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Select
            aria-label="Filter by unit"
            className="h-10 text-sm"
            value={filters.unit}
            onChange={(e) => updateFilter({ unit: e.target.value })}
          >
            <option value="">All units</option>
            {(["box_piece", "box", "piece", "bag"] as const).map((u) => (
              <option key={u} value={u}>
                {SETUP_LABEL[u]}
              </option>
            ))}
          </Select>
          <Input
            aria-label="Max boxes"
            type="number"
            min={0}
            className="h-10 text-sm"
            placeholder="Max boxes (≤)"
            value={maxBoxesText}
            onChange={(e) => {
              setPage(0);
              setMaxBoxesText(e.target.value);
            }}
          />
          <Input
            aria-label="Minimum available quantity"
            type="number"
            min={0}
            className="h-10 text-sm"
            placeholder="Min qty"
            value={minQtyText}
            onChange={(e) => {
              setPage(0);
              setMinQtyText(e.target.value);
            }}
          />
          <Input
            aria-label="Maximum available quantity"
            type="number"
            min={0}
            className="h-10 text-sm"
            placeholder="Max qty"
            value={maxQtyText}
            onChange={(e) => {
              setPage(0);
              setMaxQtyText(e.target.value);
            }}
          />
          <Select
            aria-label="Sort report"
            className="h-10 text-sm"
            value={filters.sort}
            onChange={(e) => updateFilter({ sort: e.target.value as GodownReportSort })}
          >
            <option value="godown">Sort: Godown → Company</option>
            <option value="company">Sort: Company → Tile</option>
            <option value="size">Sort: Size → Tile</option>
            <option value="qty_desc">Sort: Highest qty</option>
            <option value="qty_asc">Sort: Lowest qty</option>
          </Select>
          <div className="flex items-center gap-3 px-1 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="size-4"
                checked={filters.lowOnly}
                onChange={(e) => updateFilter({ lowOnly: e.target.checked })}
              />
              Low stock
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="size-4"
                checked={filters.includeZero}
                onChange={(e) => updateFilter({ includeZero: e.target.checked })}
              />
              Zero rows
            </label>
          </div>
        </div>

        {hasFilters && (
          <Button variant="ghost" size="sm" className="self-start" onClick={resetAll}>
            <X className="size-4" aria-hidden /> Clear all filters
          </Button>
        )}
      </Card>

      {/* Grand Total Across Matching Godowns */}
      {summary.isPending ? (
        <Skeleton className="h-24" />
      ) : summary.isError ? (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {summary.error.message}
        </p>
      ) : gt ? (
        <Card className="border-primary/30 bg-info-soft/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold tracking-wide text-primary uppercase">
                Grand total across {formatNumber(gt.godownCount)} {gt.godownCount === 1 ? "godown" : "godowns"}
              </p>
              <p className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
                <UnitTotals
                  inline
                  boxes={gt.totalBoxes}
                  loosePieces={gt.totalLoosePieces}
                  pieceOnly={gt.totalPieces}
                  bags={gt.totalBags}
                />
              </p>
            </div>
            <div className="flex flex-wrap gap-4 text-sm tabular-nums">
              <div>
                <span className="block text-xs text-muted">Total pieces (piece-counted)</span>
                <span className="font-semibold">{formatNumber(gt.totalAllPieces)} pcs</span>
              </div>
              <div>
                <span className="block text-xs text-muted">Companies / Sizes</span>
                <span className="font-semibold">
                  {formatNumber(gt.companyCount)} companies · {formatNumber(gt.sizeCount)} sizes
                </span>
              </div>
              <div>
                <span className="block text-xs text-muted">Matching lines</span>
                <span className="font-semibold">{formatNumber(gt.itemCount)}</span>
              </div>
              {gt.totalSqft > 0 && (
                <div>
                  <span className="block text-xs text-muted">Sq. Ft. (info)</span>
                  <span className="font-semibold">{formatNumber(gt.totalSqft)}</span>
                </div>
              )}
            </div>
          </div>
        </Card>
      ) : null}

      {/* Per-Godown Summary Cards */}
      {summary.data && summary.data.byGodown.length > 0 && (
        <section aria-label="Calculated totals per godown" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {summary.data.byGodown.map((g) => {
            const active = filters.godownId === g.godownId;
            return (
              <button
                key={g.godownId}
                type="button"
                onClick={() => updateFilter({ godownId: active ? "" : g.godownId })}
                className={cn(
                  "flex flex-col justify-between gap-2 rounded-card border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  active
                    ? "border-primary bg-info-soft/40 shadow-xs"
                    : "border-border bg-surface hover:border-primary/60 hover:bg-surface-muted/30",
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-semibold text-foreground">
                    <Warehouse className="size-4 text-primary" aria-hidden />
                    {g.godownName}
                  </span>
                  <Badge tone={active ? "info" : "neutral"}>
                    {formatNumber(g.itemCount)} {g.itemCount === 1 ? "item" : "items"}
                  </Badge>
                </div>
                <div className="text-lg font-semibold text-foreground tabular-nums">
                  <UnitTotals
                    inline
                    boxes={g.totalBoxes}
                    loosePieces={g.totalLoosePieces}
                    pieceOnly={g.totalPieces}
                    bags={g.totalBags}
                  />
                </div>
                <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-muted tabular-nums">
                  <span>{g.totalAllPieces > 0 ? `${formatNumber(g.totalAllPieces)} pcs total` : "Box / Bag items"}</span>
                  {g.lowStockCount > 0 && <span className="font-medium text-warning">{g.lowStockCount} low</span>}
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Company Totals & Size Totals Breakdown */}
      {summary.data && (
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold">Calculated totals by Company &amp; Size</span>
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Totals breakdown view">
              {[
                { id: "company" as const, label: "Company totals", icon: Building2 },
                { id: "size" as const, label: "Size totals", icon: Layers },
                { id: "none" as const, label: "Hide totals", icon: X },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={breakdownTab === t.id}
                    onClick={() => setBreakdownTab(t.id)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 text-xs font-medium transition-colors",
                      breakdownTab === t.id
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden />
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {breakdownTab === "company" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <h3 className="mb-2 text-xs font-semibold text-muted uppercase">
                  Total quantity for each company {filters.godownId ? "(selected godown)" : "(all shown godowns)"}
                </h3>
                {companyGrandRows.length === 0 ? (
                  <p className="text-sm text-muted">No matching company stock.</p>
                ) : (
                  <div className="max-h-64 overflow-y-auto rounded-control border border-border">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 border-b border-border bg-surface-muted/80 text-xs text-muted uppercase">
                        <tr>
                          <th className="px-3 py-2 font-medium">Company</th>
                          <th className="px-3 py-2 text-right font-medium">Stock</th>
                          <th className="px-3 py-2 text-right font-medium">Pieces</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {companyGrandRows.map((c) => (
                          <tr key={c.companyId} className="hover:bg-surface-muted/30">
                            <td className="px-3 py-2 font-medium">{c.companyName}</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              <UnitTotals inline boxes={c.boxes} loosePieces={c.loose} pieceOnly={c.pieces} bags={c.bags} />
                            </td>
                            <td className="px-3 py-2 text-right text-xs text-muted tabular-nums">
                              {c.allPieces > 0 ? `${formatNumber(c.allPieces)} pcs` : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-muted uppercase">Per-godown company breakdown</h3>
                {summary.data.byCompany.length === 0 ? (
                  <p className="text-sm text-muted">No matching rows.</p>
                ) : (
                  <div className="max-h-64 overflow-y-auto rounded-control border border-border">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 border-b border-border bg-surface-muted/80 text-xs text-muted uppercase">
                        <tr>
                          <th className="px-3 py-2 font-medium">Godown</th>
                          <th className="px-3 py-2 font-medium">Company</th>
                          <th className="px-3 py-2 text-right font-medium">Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {summary.data.byCompany.map((r) => (
                          <tr key={`${r.godownId}-${r.companyId}`} className="hover:bg-surface-muted/30">
                            <td className="px-3 py-2 text-xs text-muted">{r.godownName}</td>
                            <td className="px-3 py-2 font-medium">{r.companyName}</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              <UnitTotals
                                inline
                                boxes={r.totalBoxes}
                                loosePieces={r.totalLoosePieces}
                                pieceOnly={r.totalPieces}
                                bags={r.totalBags}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {breakdownTab === "size" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <h3 className="mb-2 text-xs font-semibold text-muted uppercase">
                  Total quantity for each size {filters.godownId ? "(selected godown)" : "(all shown godowns)"}
                </h3>
                {sizeGrandRows.length === 0 ? (
                  <p className="text-sm text-muted">No matching size stock.</p>
                ) : (
                  <div className="max-h-64 overflow-y-auto rounded-control border border-border">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 border-b border-border bg-surface-muted/80 text-xs text-muted uppercase">
                        <tr>
                          <th className="px-3 py-2 font-medium">Size</th>
                          <th className="px-3 py-2 text-right font-medium">Stock</th>
                          <th className="px-3 py-2 text-right font-medium">Pieces</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {sizeGrandRows.map((s) => (
                          <tr key={s.sizeId} className="hover:bg-surface-muted/30">
                            <td className="px-3 py-2 font-medium">{s.sizeLabel}</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              <UnitTotals inline boxes={s.boxes} loosePieces={s.loose} pieceOnly={s.pieces} bags={s.bags} />
                            </td>
                            <td className="px-3 py-2 text-right text-xs text-muted tabular-nums">
                              {s.allPieces > 0 ? `${formatNumber(s.allPieces)} pcs` : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-muted uppercase">Per-godown size breakdown</h3>
                {summary.data.bySize.length === 0 ? (
                  <p className="text-sm text-muted">No matching rows.</p>
                ) : (
                  <div className="max-h-64 overflow-y-auto rounded-control border border-border">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 border-b border-border bg-surface-muted/80 text-xs text-muted uppercase">
                        <tr>
                          <th className="px-3 py-2 font-medium">Godown</th>
                          <th className="px-3 py-2 font-medium">Size</th>
                          <th className="px-3 py-2 text-right font-medium">Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {summary.data.bySize.map((r) => (
                          <tr key={`${r.godownId}-${r.sizeId}`} className="hover:bg-surface-muted/30">
                            <td className="px-3 py-2 text-xs text-muted">{r.godownName}</td>
                            <td className="px-3 py-2 font-medium">{r.sizeLabel}</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              <UnitTotals
                                inline
                                boxes={r.totalBoxes}
                                loosePieces={r.totalLoosePieces}
                                pieceOnly={r.totalPieces}
                                bags={r.totalBags}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Paginated Individual Product Rows per Godown */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h3 className="font-semibold">
            Individual product stock by godown{" "}
            <span className="text-sm font-normal text-muted">({formatNumber(totalCount)} rows)</span>
          </h3>
          <PaginationControls page={page} totalPages={totalPages} totalCount={totalCount} pageSize={PAGE_SIZE} onPage={setPage} />
        </div>

        {items.isPending ? (
          <div className="p-4">
            <Skeleton className="h-64" />
          </div>
        ) : items.isError ? (
          <p role="alert" className="p-4 text-danger">
            {items.error.message}
          </p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-muted">No godown stock records match these filters.</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-surface-muted/40 text-xs text-muted uppercase">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Godown</th>
                    <th className="px-3 py-2.5 font-medium">Company</th>
                    <th className="px-3 py-2.5 font-medium">Tile code / Product</th>
                    <th className="px-3 py-2.5 font-medium">Size</th>
                    <th className="px-3 py-2.5 text-right font-medium">Boxes available</th>
                    <th className="px-3 py-2.5 text-right font-medium">Pieces</th>
                    <th className="px-3 py-2.5 text-right font-medium">Total stock</th>
                    <th className="px-3 py-2.5 text-right font-medium">Damaged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {rows.map((r) => (
                    <GodownRowTr key={`${r.godownId ?? "none"}-${r.productId}`} row={r} />
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="flex flex-col divide-y divide-border md:hidden" aria-label="Godown product stock">
              {rows.map((r) => {
                const boxesText =
                  r.boxes !== null
                    ? formatBoxParts(r.boxes, r.loosePieces ?? 0) || "0 boxes"
                    : "—";
                return (
                  <li key={`${r.godownId ?? "none"}-${r.productId}`} className="p-3.5 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-primary">{r.godownName}</p>
                        <Link href={`/admin/products/${r.productId}`} className="text-base font-semibold hover:underline">
                          {r.tileCode}
                        </Link>
                        <p className="text-xs text-muted">
                          {r.companyName} · {r.sizeLabel}
                        </p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="font-semibold">{showQty(r.availableQty, r)}</p>
                        {r.totalPieces !== null && (
                          <p className="text-xs text-muted">{formatQty(r.totalPieces, "piece")}</p>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted tabular-nums">
                      <span>Boxes: {boxesText}</span>
                      {r.damagedQty > 0 && <span className="font-medium text-danger">Damaged: {showQty(r.damagedQty, r)}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="flex items-center justify-between border-t border-border px-4 py-3">
              <span className="text-xs text-muted">
                Page {page + 1} of {totalPages}
              </span>
              <PaginationControls page={page} totalPages={totalPages} totalCount={totalCount} pageSize={PAGE_SIZE} onPage={setPage} />
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

const GodownRowTr = memo(function GodownRowTr({ row: r }: { row: ReturnType<typeof useGodownInventoryReport>["data"] extends infer D ? D extends { rows: (infer R)[] } ? R : never : never }) {
  const boxesLabel = r.boxes !== null ? formatBoxParts(r.boxes, r.loosePieces ?? 0) || "0 boxes" : "—";
  return (
    <tr className="hover:bg-surface-muted/35">
      <td className="px-3 py-2.5 font-medium">{r.godownName}</td>
      <td className="px-3 py-2.5">{r.companyName}</td>
      <td className="px-3 py-2.5">
        <Link href={`/admin/products/${r.productId}`} className="font-semibold text-primary hover:underline">
          {r.tileCode}
        </Link>
        {r.isLowStock && (
          <Badge tone="warning" className="ml-2">
            Low
          </Badge>
        )}
      </td>
      <td className="px-3 py-2.5">{r.sizeLabel}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">{boxesLabel}</td>
      <td className="px-3 py-2.5 text-right text-muted tabular-nums">
        {r.totalPieces !== null ? formatQty(r.totalPieces, "piece") : "—"}
      </td>
      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{showQty(r.availableQty, r)}</td>
      <td className={cn("px-3 py-2.5 text-right tabular-nums", r.damagedQty > 0 ? "font-medium text-danger" : "text-muted")}>
        {r.damagedQty > 0 ? showQty(r.damagedQty, r) : "—"}
      </td>
    </tr>
  );
});

function PaginationControls({
  page,
  totalPages,
  totalCount,
  pageSize,
  onPage,
}: {
  page: number;
  totalPages: number;
  totalCount: number;
  pageSize: number;
  onPage: (next: number) => void;
}) {
  if (totalCount <= pageSize) return null;
  return (
    <div className="flex items-center gap-1.5">
      <Button
        variant="outline"
        size="sm"
        disabled={page === 0}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft className="size-4" aria-hidden /> Prev
      </Button>
      <span className="px-2 text-xs text-muted tabular-nums">
        {page + 1} / {totalPages}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page + 1 >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        Next <ChevronRight className="size-4" aria-hidden />
      </Button>
    </div>
  );
}
