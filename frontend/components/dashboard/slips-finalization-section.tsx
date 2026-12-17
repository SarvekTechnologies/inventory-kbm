"use client";

import {
  Boxes,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  History,
  Paperclip,
  Search,
  UserCheck,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { showQty } from "@/frontend/components/products/stock-actions";
import { fmtDateTime, shiftISTDate, todayISTDate } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useDebouncedValue } from "@/frontend/hooks/use-debounced-value";
import { cn } from "@/frontend/lib/cn";
import {
  useProfileDirectory,
  useSlipFinalizationHistory,
  useTodaySlipsSummary,
  type FinalizationHistoryFilters,
  type FinalizationHistoryRow,
  type TodaySlipRecord,
} from "@/frontend/queries/dashboard";
import { useMasterList } from "@/frontend/queries/master-data";
import { formatBoxParts, formatHistoryQty, movementBeforeAfter } from "@/shared/boxes";
import { formatNumber } from "@/shared/catalog";
import { summarizeSlipQuantities, type SlipStatus } from "@/shared/slips";

type ViewTab = "today" | "history";

function statusLabel(status: SlipStatus): { label: string; tone: "info" | "success" | "warning" | "danger" | "neutral" } {
  if (status === "finalized") return { label: "Finalized", tone: "success" };
  if (status === "submitted") return { label: "Pending", tone: "info" };
  if (status === "draft") return { label: "Pending (Draft)", tone: "neutral" };
  if (status === "reversed") return { label: "Undone", tone: "warning" };
  if (status === "rejected") return { label: "Rejected", tone: "danger" };
  return { label: "Cancelled", tone: "warning" };
}

function formatTotalSummary(boxes: number, loose: number, bags: number, singlePcs: number): { main: string; extra: string } {
  const main = formatBoxParts(boxes, loose) || (bags > 0 ? `${formatNumber(bags)} ${bags === 1 ? "bag" : "bags"}` : singlePcs > 0 ? `${formatNumber(singlePcs)} pcs` : "0 boxes");
  const extras = [
    (boxes > 0 || loose > 0) && bags > 0 ? `${formatNumber(bags)} ${bags === 1 ? "bag" : "bags"}` : null,
    (boxes > 0 || loose > 0 || bags > 0) && singlePcs > 0 ? `${formatNumber(singlePcs)} single pcs` : null,
  ].filter(Boolean);
  return { main, extra: extras.join(" · ") };
}

/**
 * Today's Loading Slips & Permanent Admin Finalization History.
 */
export function SlipsFinalizationSection() {
  const [tab, setTab] = useState<ViewTab>("today");
  const today = useMemo(() => todayISTDate(), []);
  const [filters, setFilters] = useState<FinalizationHistoryFilters>({
    fromDate: today,
    toDate: today,
    status: "all",
    adminId: "",
    staffId: "",
    godownId: "",
    slipQ: "",
    productQ: "",
  });

  const summary = useTodaySlipsSummary();
  const debouncedSlipQ = useDebouncedValue(filters.slipQ, 250);
  const debouncedProductQ = useDebouncedValue(filters.productQ, 250);
  const queryFilters = useMemo(
    () => ({ ...filters, slipQ: debouncedSlipQ, productQ: debouncedProductQ }),
    [filters, debouncedSlipQ, debouncedProductQ],
  );
  const history = useSlipFinalizationHistory(queryFilters, tab === "history");
  const profiles = useProfileDirectory(tab === "history");
  const godownsQuery = useMasterList("godowns");
  const godowns = useMemo(() => godownsQuery.data ?? [], [godownsQuery.data]);

  const d = summary.data;
  const loadedText = d
    ? formatTotalSummary(d.boxesLoadedToday, d.loosePcsLoadedToday, d.bagsLoadedToday, d.singlePcsLoadedToday)
    : null;
  const finalizedText = d
    ? formatTotalSummary(d.boxesFinalizedToday, d.loosePcsFinalizedToday, d.bagsFinalizedToday, d.singlePcsFinalizedToday)
    : null;

  const admins = useMemo(() => (profiles.data ?? []).filter((p) => p.role === "admin"), [profiles.data]);
  const staffList = useMemo(() => profiles.data ?? [], [profiles.data]);

  const historySummary = useMemo(() => {
    const rows = history.data ?? [];
    const items = rows.flatMap((r) =>
      r.productId && r.qty !== null && r.unit && r.stockUnit
        ? [
            {
              godownId: r.godownId ?? "",
              godownName: r.godownName ?? "",
              stockUnit: r.stockUnit,
              unit: r.unit,
              piecesPerBox: r.piecesPerBox,
              qty: r.qty,
            },
          ]
        : [],
    );
    const slipCount = new Set(rows.map((r) => r.slipId)).size;
    return { slipCount, rowCount: rows.length, totals: summarizeSlipQuantities(items) };
  }, [history.data]);

  const openAdminHistory = (adminId: string | null) => {
    if (!adminId) return;
    setFilters((f) => ({ ...f, fromDate: today, toDate: today, status: "finalized", adminId }));
    setTab("history");
  };

  const resetFilters = () =>
    setFilters({
      fromDate: today,
      toDate: today,
      status: "all",
      adminId: "",
      staffId: "",
      godownId: "",
      slipQ: "",
      productQ: "",
    });

  const hasNonDefaultFilters =
    filters.fromDate !== today ||
    filters.toDate !== today ||
    filters.status !== "all" ||
    Boolean(filters.adminId || filters.staffId || filters.godownId || filters.slipQ.trim() || filters.productQ.trim());

  return (
    <div className="flex flex-col gap-5">
      {/* D. Today's Statistics Strip */}
      {summary.isPending ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : summary.isError ? (
        <p role="alert" className="rounded-control bg-danger-soft px-3 py-2 text-sm text-danger">
          {summary.error.message}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <MiniStat icon={<ClipboardList className="size-4 text-primary" aria-hidden />} label="Created today" value={formatNumber(d!.createdToday)} />
            <MiniStat icon={<CheckCircle2 className="size-4 text-success" aria-hidden />} label="Finalized today" value={formatNumber(d!.finalizedToday)} tone="success" />
            <MiniStat
              icon={<Clock className="size-4 text-warning" aria-hidden />}
              label="Pending slips"
              value={formatNumber(d!.pendingSlips)}
              sub={d!.waitingSlips !== d!.pendingSlips ? `${d!.waitingSlips} waiting · ${d!.pendingSlips - d!.waitingSlips} draft` : "Awaiting finalization"}
              tone={d!.pendingSlips > 0 ? "info" : undefined}
            />
            <MiniStat icon={<Boxes className="size-4 text-primary" aria-hidden />} label="Boxes loaded today" value={loadedText!.main} sub={loadedText!.extra || undefined} />
            <MiniStat icon={<UserCheck className="size-4 text-success" aria-hidden />} label="Boxes finalized today" value={finalizedText!.main} sub={finalizedText!.extra || undefined} />
          </div>

          {/* Admin-wise finalization activity */}
          <div className="rounded-control border border-border bg-surface-muted/30 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted uppercase">
                <UserCheck className="size-3.5 text-success" aria-hidden />
                Admin finalization activity today (IST)
              </p>
              <span className="text-xs text-muted">Click an admin to view their finalized history</span>
            </div>
            {d!.adminActivity.length === 0 ? (
              <p className="text-sm text-muted">No slips finalized yet today.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {d!.adminActivity.map((a) => {
                  const qtyLabel = formatTotalSummary(a.boxesFinalized, a.loosePcsFinalized, a.bagsFinalized, 0).main;
                  return (
                    <li key={a.adminId ?? a.adminName}>
                      <button
                        type="button"
                        onClick={() => openAdminHistory(a.adminId)}
                        className="inline-flex flex-wrap items-center gap-2 rounded-control border border-border bg-surface px-3 py-1.5 text-sm transition-colors hover:border-primary hover:bg-info-soft/40 focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="font-semibold text-foreground">{a.adminName}</span>
                        <Badge tone="success">
                          {a.slipsFinalized} {a.slipsFinalized === 1 ? "slip" : "slips"}
                        </Badge>
                        <span className="font-medium text-foreground tabular-nums">{qtyLabel}</span>
                        {a.lastFinalizedAt && (
                          <span className="text-xs text-muted">last {fmtDateTime(a.lastFinalizedAt)}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      {/* View Switcher: Today's Slips vs Searchable Finalization History */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Daily slips and finalization history">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "today"}
            onClick={() => setTab("today")}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-control border px-3.5 text-sm font-medium transition-colors",
              tab === "today" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
            )}
          >
            <FileText className="size-4" aria-hidden />
            Today&apos;s Loading Slips {d ? `(${d.todaySlips.length})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "history"}
            onClick={() => setTab("history")}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-control border px-3.5 text-sm font-medium transition-colors",
              tab === "history" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
            )}
          >
            <History className="size-4" aria-hidden />
            Finalization History
          </button>
        </div>
        {d && <span className="text-xs text-muted">IST Date: {d.istDate}</span>}
      </div>

      {tab === "today" ? (
        <TodaySlipsPanel slips={d?.todaySlips} pending={summary.isPending} />
      ) : (
        <div className="flex flex-col gap-4">
          {/* E. Multi-criteria History Filters */}
          <div className="flex flex-col gap-3 rounded-control border border-border bg-surface-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Calendar className="mr-1 size-4 text-muted" aria-hidden />
                {[
                  { label: "Today", from: today, to: today },
                  { label: "Yesterday", from: shiftISTDate(today, -1), to: shiftISTDate(today, -1) },
                  { label: "Last 5 days", from: shiftISTDate(today, -4), to: today },
                ].map((preset) => {
                  const active = filters.fromDate === preset.from && filters.toDate === preset.to;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setFilters((f) => ({ ...f, fromDate: preset.from, toDate: preset.to }))}
                      className={cn(
                        "h-8 rounded-control border px-2.5 text-xs font-medium transition-colors",
                        active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface text-muted hover:bg-surface-muted",
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              {hasNonDefaultFilters && (
                <Button variant="ghost" size="sm" onClick={resetFilters}>
                  <X className="size-3.5" aria-hidden /> Reset filters
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  aria-label="Filter by slip number"
                  className="h-9 pl-8 text-sm"
                  placeholder="Slip no (e.g. LS-...)"
                  value={filters.slipQ}
                  onChange={(e) => setFilters((f) => ({ ...f, slipQ: e.target.value }))}
                />
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  aria-label="Filter by product tile code"
                  className="h-9 pl-8 text-sm"
                  placeholder="Product / tile name..."
                  value={filters.productQ}
                  onChange={(e) => setFilters((f) => ({ ...f, productQ: e.target.value }))}
                />
              </div>
              <Select
                aria-label="Filter by status"
                className="h-9 text-sm"
                value={filters.status}
                onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as FinalizationHistoryFilters["status"] }))}
              >
                <option value="all">Status: All (Finalized + Pending)</option>
                <option value="finalized">Finalized only</option>
                <option value="pending">Pending only</option>
                <option value="reversed">Undone (Finalized &amp; Reversed)</option>
              </Select>
              <Select
                aria-label="Filter by godown"
                className="h-9 text-sm"
                value={filters.godownId}
                onChange={(e) => setFilters((f) => ({ ...f, godownId: e.target.value }))}
              >
                <option value="">All godowns</option>
                {godowns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter by finalizing admin"
                className="h-9 text-sm"
                value={filters.adminId}
                onChange={(e) => setFilters((f) => ({ ...f, adminId: e.target.value }))}
              >
                <option value="">All admins (Finalized by)</option>
                {admins.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.fullName}
                    {a.active ? "" : " (inactive)"}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter by creating staff"
                className="h-9 text-sm"
                value={filters.staffId}
                onChange={(e) => setFilters((f) => ({ ...f, staffId: e.target.value }))}
              >
                <option value="">All staff (Created by)</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                    {s.active ? "" : " (inactive)"}
                  </option>
                ))}
              </Select>
              <Input
                type="date"
                aria-label="From date (IST)"
                min={shiftISTDate(today, -4)}
                max={today}
                className="h-9 text-sm"
                value={filters.fromDate}
                onChange={(e) => setFilters((f) => ({ ...f, fromDate: e.target.value }))}
              />
              <Input
                type="date"
                aria-label="To date (IST)"
                min={shiftISTDate(today, -4)}
                max={today}
                className="h-9 text-sm"
                value={filters.toDate}
                onChange={(e) => setFilters((f) => ({ ...f, toDate: e.target.value }))}
              />
            </div>
          </div>

          {/* Filtered Summary Pill */}
          {history.data && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-surface px-3 py-2 text-sm">
              <span className="text-muted">
                Showing <strong className="text-foreground">{historySummary.rowCount}</strong> line{historySummary.rowCount === 1 ? "" : "s"} across{" "}
                <strong className="text-foreground">{historySummary.slipCount}</strong> slip{historySummary.slipCount === 1 ? "" : "s"}
              </span>
              <span className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">
                <span>
                  Total Boxes:{" "}
                  <span className="text-primary">{formatNumber(historySummary.totals.totalBoxes)}</span>
                </span>
                {historySummary.totals.totalLoosePieces > 0 && (
                  <Badge tone="neutral">+ {formatNumber(historySummary.totals.totalLoosePieces)} loose pcs</Badge>
                )}
                {historySummary.totals.totalBags > 0 && (
                  <Badge tone="info">{formatNumber(historySummary.totals.totalBags)} bags</Badge>
                )}
                {historySummary.totals.totalSinglePieces > 0 && (
                  <Badge tone="neutral">{formatNumber(historySummary.totals.totalSinglePieces)} single pcs</Badge>
                )}
              </span>
            </div>
          )}

          <FinalizationHistoryTable rows={history.data} pending={history.isPending} error={history.isError ? history.error.message : null} />
        </div>
      )}
    </div>
  );
}

function MiniStat({
  icon,
  label,
  value,
  sub,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  tone?: "info" | "success";
}) {
  return (
    <div
      className={cn(
        "flex flex-col justify-between gap-1 rounded-control border p-3",
        tone === "info" && "border-primary/40 bg-info-soft/30",
        tone === "success" && "border-success/40 bg-success-soft/30",
        !tone && "border-border bg-surface",
      )}
    >
      <span className="flex items-center justify-between gap-1.5 text-xs text-muted">
        <span>{label}</span>
        {icon}
      </span>
      <div>
        <p className="text-lg font-semibold text-foreground tabular-nums">{value}</p>
        {sub && <p className="text-xs text-muted">{sub}</p>}
      </div>
    </div>
  );
}

function TodaySlipsPanel({ slips, pending }: { slips: TodaySlipRecord[] | undefined; pending: boolean }) {
  if (pending) return <Skeleton className="h-44" />;
  if (!slips || slips.length === 0) {
    return <p className="rounded-control border border-dashed border-border py-6 text-center text-sm text-muted">No loading slips created today yet.</p>;
  }

  return (
    <ul className="flex flex-col gap-3" aria-label="Today's loading slips">
      {slips.map((s) => {
        const badge = statusLabel(s.status);
        const boxSummary = summarizeSlipQuantities(
          s.lines.map((l) => ({
            godownId: l.godownId,
            godownName: l.godownName,
            stockUnit: l.stockUnit,
            unit: l.unit,
            piecesPerBox: l.piecesPerBox,
            qty: l.qty,
          })),
        );
        const boxTotalLabel = formatTotalSummary(
          boxSummary.totalBoxes,
          boxSummary.totalLoosePieces,
          boxSummary.totalBags,
          boxSummary.totalSinglePieces,
        );
        const godowns = [...new Set(s.lines.map((l) => l.godownName).filter(Boolean))];

        return (
          <li key={s.id} className="overflow-hidden rounded-control border border-border bg-surface">
            <div className="flex flex-wrap items-start justify-between gap-3 bg-surface-muted/30 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/admin/slips/${s.id}`} className="text-base font-semibold text-foreground hover:text-primary hover:underline">
                    {s.slipNo}
                  </Link>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  {s.hasAttachment && (
                    <span className="inline-flex items-center gap-1 text-xs text-muted">
                      <Paperclip className="size-3" aria-hidden /> Attachment
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Staff: <strong className="font-medium text-foreground">{s.createdByName ?? "Unknown"}</strong> · Created{" "}
                  <span className="tabular-nums">{fmtDateTime(s.createdAt, true)} IST</span>
                  {s.customerName ? ` · ${s.customerName}` : ""}
                  {s.vehicleNo ? ` · ${s.vehicleNo}` : ""}
                </p>
                {s.finalizedAt && (
                  <p className="mt-0.5 text-xs text-success">
                    Finalized by <strong>{s.finalizedByName ?? "Admin"}</strong> at{" "}
                    <span className="tabular-nums">{fmtDateTime(s.finalizedAt, true)} IST</span>
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                <span className="text-sm font-semibold text-foreground tabular-nums">
                  {s.lines.length > 0 ? boxTotalLabel.main : "Uploaded photo"}
                </span>
                <span className="text-xs text-muted">
                  {s.lines.length} {s.lines.length === 1 ? "product" : "products"}
                  {boxTotalLabel.extra ? ` · ${boxTotalLabel.extra}` : ""}
                </span>
                {godowns.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1">
                    {godowns.map((g) => (
                      <span key={g} className="inline-flex items-center gap-1 rounded bg-surface-muted px-1.5 py-0.5 text-xs text-muted">
                        <Warehouse className="size-3" aria-hidden /> {g}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {s.lines.length > 0 && (
              <ul className="divide-y divide-border/60 border-t border-border/70 px-4 py-1 text-sm">
                {s.lines.map((l) => (
                  <li key={`${s.id}-${l.lineNo}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0">
                      <Link href={`/admin/products/${l.productId}`} className="font-medium hover:text-primary hover:underline">
                        {l.tileCode}
                      </Link>
                      <span className="ml-2 text-xs text-muted">
                        {l.companyName} · {l.sizeLabel} · {l.godownName}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">
                      {showQty(l.qty, { unit: l.unit, piecesPerBox: l.unit === "piece" ? l.piecesPerBox : null })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function FinalizationHistoryTable({
  rows,
  pending,
  error,
}: {
  rows: FinalizationHistoryRow[] | undefined;
  pending: boolean;
  error: string | null;
}) {
  if (pending) return <Skeleton className="h-52" />;
  if (error) return <p className="text-danger">{error}</p>;
  if (!rows || rows.length === 0) {
    return <p className="rounded-control border border-dashed border-border py-8 text-center text-sm text-muted">No loading slip or finalization records match these filters.</p>;
  }

  return (
    <>
      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-control border border-border lg:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface-muted/40 text-xs text-muted uppercase">
            <tr>
              <th className="px-3 py-2.5 font-medium">Slip</th>
              <th className="px-3 py-2.5 font-medium">Created by</th>
              <th className="px-3 py-2.5 font-medium">Finalized by</th>
              <th className="px-3 py-2.5 font-medium">Product</th>
              <th className="px-3 py-2.5 text-right font-medium">Quantity</th>
              <th className="px-3 py-2.5 font-medium">Godown</th>
              <th className="px-3 py-2.5 font-medium">Time (IST)</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-surface">
            {rows.map((r, idx) => {
              const st = statusLabel(r.status);
              const qtyDisplay =
                r.qty !== null && r.unit
                  ? showQty(r.qty, { unit: r.unit, piecesPerBox: r.unit === "piece" ? r.piecesPerBox : null })
                  : "—";
              const spec = r.stockUnit ? { unit: r.stockUnit, piecesPerBox: r.piecesPerBox } : null;
              const deductionFlow =
                spec && r.qtyAfter !== null && r.deductedQty !== null
                  ? movementBeforeAfter(r.qtyAfter, -r.deductedQty)
                  : null;
              const leftDisplay =
                spec && r.qtyAfter !== null
                  ? formatHistoryQty(r.qtyAfter, spec)
                  : null;
              return (
                <tr key={`${r.slipId}-${r.lineNo ?? "empty"}-${idx}`} className="hover:bg-surface-muted/35">
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <Link href={`/admin/slips/${r.slipId}`} className="font-semibold text-primary hover:underline">
                      {r.slipNo}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="block font-medium">{r.createdByName ?? "—"}</span>
                    <span className="block text-xs text-muted tabular-nums">{fmtDateTime(r.createdAt)}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    {r.finalizedByName ? <span className="font-medium">{r.finalizedByName}</span> : <span className="text-muted">—</span>}
                  </td>
                  <td className="px-3 py-2.5">
                    {r.productId && r.tileCode ? (
                      <>
                        <Link href={`/admin/products/${r.productId}`} className="font-medium hover:text-primary hover:underline">
                          {r.tileCode}
                        </Link>
                        <span className="block text-xs text-muted">
                          {r.companyName} · {r.sizeLabel}
                        </span>
                      </>
                    ) : (
                      <span className="text-xs text-muted">Uploaded photo — awaiting tiles</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    <span className="font-semibold">{qtyDisplay}</span>
                    {r.deductedQty !== null && spec && (
                      <span className="block text-xs text-danger">
                        −{formatHistoryQty(r.deductedQty, spec)}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span>{r.godownName ?? "—"}</span>
                    {deductionFlow && spec ? (
                      <span className="block text-xs text-muted tabular-nums">
                        {formatHistoryQty(deductionFlow.before, spec)} → {formatHistoryQty(deductionFlow.after, spec)}
                      </span>
                    ) : (
                      leftDisplay !== null && <span className="block text-xs text-muted tabular-nums">left: {leftDisplay}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums">
                    {fmtDateTime(r.finalizedAt ?? r.createdAt, true)}
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile & tablet cards */}
      <ul className="flex flex-col gap-2.5 lg:hidden" aria-label="Finalization history records">
        {rows.map((r, idx) => {
          const st = statusLabel(r.status);
          const qtyDisplay =
            r.qty !== null && r.unit
              ? showQty(r.qty, { unit: r.unit, piecesPerBox: r.unit === "piece" ? r.piecesPerBox : null })
              : "Uploaded photo";
          return (
            <li key={`${r.slipId}-${r.lineNo ?? "empty"}-${idx}`} className="rounded-control border border-border bg-surface p-3 text-sm">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <Link href={`/admin/slips/${r.slipId}`} className="font-semibold text-primary hover:underline">
                  {r.slipNo}
                </Link>
                <Badge tone={st.tone}>{st.label}</Badge>
              </div>
              <p className="font-medium">
                {r.tileCode ? `${r.tileCode} · ${r.companyName} · ${r.sizeLabel}` : "Uploaded photo — awaiting tiles"}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-muted">Quantity: </span>
                  <strong className="tabular-nums">{qtyDisplay}</strong>
                </div>
                <div>
                  <span className="text-muted">Godown: </span>
                  <strong>{r.godownName ?? "—"}</strong>
                </div>
                <div>
                  <span className="text-muted">Staff: </span>
                  <span>{r.createdByName ?? "—"}</span>
                </div>
                <div>
                  <span className="text-muted">Admin: </span>
                  <span>{r.finalizedByName ?? "—"}</span>
                </div>
              </div>
              <p className="mt-1.5 text-xs text-muted tabular-nums">
                {r.finalizedAt ? `Finalized: ${fmtDateTime(r.finalizedAt, true)} IST` : `Created: ${fmtDateTime(r.createdAt, true)} IST`}
              </p>
            </li>
          );
        })}
      </ul>
    </>
  );
}
