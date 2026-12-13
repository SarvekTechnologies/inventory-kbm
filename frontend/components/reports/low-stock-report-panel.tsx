"use client";

import {
  AlertOctagon,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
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
import { exportLowStockReport, type ReportExportFormat } from "@/frontend/lib/export-reports";
import { useMasterList } from "@/frontend/queries/master-data";
import {
  DEFAULT_LOW_STOCK_FILTERS,
  useLowStockReport,
  type LowStockReportFilters,
} from "@/frontend/queries/reports";
import { formatBoxParts } from "@/shared/boxes";
import { formatNumber, formatQty } from "@/shared/catalog";

const PAGE_SIZE = 25;
const BOX_PRESETS = [20, 40, 60, 100] as const;

export function LowStockReportPanel() {
  const toast = useToast();
  const online = useOnlineStatus();
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const sizes = (useMasterList("sizes").data ?? []).filter((s) => s.status === "active");
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");

  const [filters, setFilters] = useState<LowStockReportFilters>(DEFAULT_LOW_STOCK_FILTERS);
  const [boxLimitText, setBoxLimitText] = useState(String(DEFAULT_LOW_STOCK_FILTERS.maxBoxes));
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState<{ format: ReportExportFormat; rows: number } | null>(null);

  const debouncedQ = useDebouncedValue(filters.q, 250);
  const debouncedBoxes = useDebouncedValue(boxLimitText, 250);

  const queryFilters = useMemo<LowStockReportFilters>(() => {
    const parsed = Number(debouncedBoxes);
    const maxBoxes = Number.isFinite(parsed) && parsed >= 0 ? parsed : filters.maxBoxes;
    return {
      ...filters,
      q: debouncedQ,
      maxBoxes,
    };
  }, [filters, debouncedQ, debouncedBoxes]);

  const report = useLowStockReport(queryFilters, page, PAGE_SIZE, true);

  function update(patch: Partial<LowStockReportFilters>) {
    setPage(0);
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  function pickPreset(boxes: number) {
    setPage(0);
    setBoxLimitText(String(boxes));
    setFilters((prev) => ({ ...prev, thresholdMode: "boxes", maxBoxes: boxes }));
  }

  function resetAll() {
    setPage(0);
    setBoxLimitText(String(DEFAULT_LOW_STOCK_FILTERS.maxBoxes));
    setFilters(DEFAULT_LOW_STOCK_FILTERS);
  }

  const handleExport = useCallback(
    async (format: ReportExportFormat) => {
      setExporting({ format, rows: 0 });
      try {
        const count = await exportLowStockReport(queryFilters, format, (rows) =>
          setExporting({ format, rows }),
        );
        if (count === 0) toast.info("No low-stock products match these filters.");
        else toast.success(`Exported ${formatNumber(count)} low-stock rows (${format.toUpperCase()}).`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Export failed.");
      } finally {
        setExporting(null);
      }
    },
    [queryFilters, toast],
  );

  const rows = report.data?.rows ?? [];
  const totalCount = report.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Low-Stock Report (Custom Box Threshold)</h2>
            <p className="text-sm text-muted">
              Calculated from actual available stock respecting godown-wise balances and each tile&apos;s box-to-piece conversion.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="md"
              disabled={!online || exporting !== null}
              loading={exporting?.format === "xlsx"}
              onClick={() => void handleExport("xlsx")}
            >
              <FileSpreadsheet className="size-4" aria-hidden />
              {exporting?.format === "xlsx" && exporting.rows > 0
                ? `${formatNumber(exporting.rows)} rows…`
                : "Download Excel (.xlsx)"}
            </Button>
            <Button
              variant="outline"
              size="md"
              disabled={!online || exporting !== null}
              loading={exporting?.format === "csv"}
              onClick={() => void handleExport("csv")}
            >
              <Download className="size-4" aria-hidden />
              {exporting?.format === "csv" && exporting.rows > 0
                ? `${formatNumber(exporting.rows)} rows…`
                : "Download CSV"}
            </Button>
          </div>
        </div>

        {/* Threshold Presets & Custom Box Limit */}
        <div className="flex flex-col gap-3 rounded-control border border-border bg-surface-muted/30 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">Threshold:</span>
            {BOX_PRESETS.map((n) => {
              const active = filters.thresholdMode === "boxes" && Number(boxLimitText) === n;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => pickPreset(n)}
                  className={cn(
                    "h-9 rounded-control border px-3 text-sm font-medium transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-surface text-foreground hover:bg-surface-muted",
                  )}
                >
                  ≤ {n} boxes
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => update({ thresholdMode: "product" })}
              className={cn(
                "h-9 rounded-control border px-3 text-sm font-medium transition-colors",
                filters.thresholdMode === "product"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-surface text-foreground hover:bg-surface-muted",
              )}
            >
              Saved product alert
            </button>

            <div className="flex items-center gap-1.5 sm:ml-2">
              <label htmlFor="custom-box-limit" className="text-xs font-medium text-muted">
                Custom boxes ≤
              </label>
              <Input
                id="custom-box-limit"
                type="number"
                min={0}
                step="1"
                className="h-9 w-24 text-sm"
                value={boxLimitText}
                onChange={(e) => {
                  setPage(0);
                  setBoxLimitText(e.target.value);
                  if (filters.thresholdMode !== "boxes") {
                    setFilters((prev) => ({ ...prev, thresholdMode: "boxes" }));
                  }
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-sm">
            <div className="flex items-center gap-1.5" role="group" aria-label="Stock calculation scope">
              <span className="text-xs font-semibold text-muted uppercase">Check:</span>
              <button
                type="button"
                onClick={() => update({ scope: "godown" })}
                className={cn(
                  "h-8 rounded-control border px-2.5 text-xs font-medium",
                  filters.scope === "godown"
                    ? "border-primary bg-info-soft text-primary"
                    : "border-border bg-surface text-muted hover:text-foreground",
                )}
              >
                Per Godown (separated)
              </button>
              <button
                type="button"
                onClick={() => update({ scope: "product" })}
                className={cn(
                  "h-8 rounded-control border px-2.5 text-xs font-medium",
                  filters.scope === "product"
                    ? "border-primary bg-info-soft text-primary"
                    : "border-border bg-surface text-muted hover:text-foreground",
                )}
              >
                Combined across godowns
              </button>
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                className="size-4"
                checked={filters.includeZero}
                onChange={(e) => update({ includeZero: e.target.checked })}
              />
              Include 0 stock
            </label>

            {filters.thresholdMode === "boxes" && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={filters.includeNonBox}
                  onChange={(e) => update({ includeNonBox: e.target.checked })}
                />
                Include Piece-only / Bag-only (≤ {queryFilters.maxBoxes})
              </label>
            )}
          </div>
        </div>

        {/* Search & Dimension Filters */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Search tile code, company, size, or godown"
              className="h-11 pl-9 text-sm"
              placeholder="Search tile code, company, size, godown..."
              value={filters.q}
              onChange={(e) => update({ q: e.target.value })}
            />
          </div>
          <Select
            aria-label="Filter by godown"
            className="h-11 text-sm"
            value={filters.godownId}
            onChange={(e) => update({ godownId: e.target.value })}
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
            onChange={(e) => update({ companyId: e.target.value })}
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
            onChange={(sizeIds) => update({ sizeIds })}
          />
        </div>

        {(filters.q || filters.godownId || filters.companyId || filters.sizeIds.length > 0) && (
          <Button variant="ghost" size="sm" className="self-start" onClick={resetAll}>
            <X className="size-4" aria-hidden /> Reset report filters
          </Button>
        )}
      </Card>

      {/* Results Table */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h3 className="font-semibold">
            Low-stock items{" "}
            <span className="text-sm font-normal text-muted">
              ({formatNumber(totalCount)} matching)
            </span>
          </h3>
          {totalCount > PAGE_SIZE && (
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                <ChevronLeft className="size-4" aria-hidden /> Prev
              </Button>
              <span className="px-2 text-xs text-muted tabular-nums">
                {page + 1} / {totalPages}
              </span>
              <Button variant="outline" size="sm" disabled={page + 1 >= totalPages} onClick={() => setPage(page + 1)}>
                Next <ChevronRight className="size-4" aria-hidden />
              </Button>
            </div>
          )}
        </div>

        {report.isPending ? (
          <div className="p-4">
            <Skeleton className="h-64" />
          </div>
        ) : report.isError ? (
          <p role="alert" className="p-4 text-danger">
            {report.error.message}
          </p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-muted">No products fall under this low-stock limit.</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-surface-muted/40 text-xs text-muted uppercase">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Company</th>
                    <th className="px-3 py-2.5 font-medium">Tile code</th>
                    <th className="px-3 py-2.5 font-medium">Size</th>
                    <th className="px-3 py-2.5 font-medium">Godown</th>
                    <th className="px-3 py-2.5 text-right font-medium">Available boxes</th>
                    <th className="px-3 py-2.5 text-right font-medium">Available pieces</th>
                    <th className="px-3 py-2.5 text-right font-medium">Threshold</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {rows.map((r) => {
                    const out = r.availableQty <= 0;
                    const boxesLabel =
                      r.availableBoxes !== null
                        ? formatBoxParts(r.availableBoxes, r.availableLoosePieces ?? 0) || "0 boxes"
                        : showQty(r.availableQty, r);
                    const thresholdLabel =
                      queryFilters.thresholdMode === "boxes"
                        ? `≤ ${formatNumber(queryFilters.maxBoxes)} boxes`
                        : r.effectiveThresholdBoxes !== null
                          ? `≤ ${formatNumber(r.effectiveThresholdBoxes)} boxes`
                          : `≤ ${formatQty(r.lowStockThreshold, r.unit)}`;

                    return (
                      <tr key={`${r.productId}-${r.godownId ?? "none"}`} className="hover:bg-surface-muted/35">
                        <td className="px-3 py-2.5">{r.companyName}</td>
                        <td className="px-3 py-2.5">
                          <Link href={`/admin/products/${r.productId}`} className="font-semibold text-primary hover:underline">
                            {r.tileCode}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5">{r.sizeLabel}</td>
                        <td className="px-3 py-2.5">
                          <span className="font-medium">{r.godownName}</span>
                          {queryFilters.scope === "product" && r.godownBreakdown && r.godownBreakdown !== r.godownName && (
                            <span className="block text-xs text-muted">{r.godownBreakdown}</span>
                          )}
                        </td>
                        <td className={cn("px-3 py-2.5 text-right font-semibold tabular-nums", out ? "text-danger" : "text-warning")}>
                          {boxesLabel}
                        </td>
                        <td className="px-3 py-2.5 text-right text-muted tabular-nums">
                          {r.availablePieces !== null ? formatQty(r.availablePieces, "piece") : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs text-muted tabular-nums">{thresholdLabel}</td>
                        <td className="px-3 py-2.5">
                          {out ? (
                            <Badge tone="danger">
                              <AlertOctagon className="size-3" aria-hidden /> Out
                            </Badge>
                          ) : (
                            <Badge tone="warning">
                              <AlertTriangle className="size-3" aria-hidden /> Low
                            </Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="flex flex-col divide-y divide-border md:hidden" aria-label="Low stock items">
              {rows.map((r) => {
                const out = r.availableQty <= 0;
                const boxesLabel =
                  r.availableBoxes !== null
                    ? formatBoxParts(r.availableBoxes, r.availableLoosePieces ?? 0) || "0 boxes"
                    : showQty(r.availableQty, r);
                return (
                  <li key={`${r.productId}-${r.godownId ?? "none"}`} className="p-3.5 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link href={`/admin/products/${r.productId}`} className="font-semibold text-primary hover:underline">
                          {r.tileCode}
                        </Link>
                        <p className="text-xs text-muted">
                          {r.companyName} · {r.sizeLabel} · {r.godownName}
                        </p>
                      </div>
                      <Badge tone={out ? "danger" : "warning"}>{out ? "Out of stock" : "Low"}</Badge>
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2 tabular-nums">
                      <span className={cn("font-semibold", out ? "text-danger" : "text-warning")}>{boxesLabel}</span>
                      {r.availablePieces !== null && (
                        <span className="text-xs text-muted">{formatQty(r.availablePieces, "piece")}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
