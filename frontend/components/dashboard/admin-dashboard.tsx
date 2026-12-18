"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Boxes,
  Building2,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  PackageMinus,
  PackagePlus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Warehouse,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { CompanyTable } from "@/frontend/components/dashboard/company-table";
import {
  DASHBOARD_SECTIONS,
  useDashboardLayout,
  type DashboardSectionId,
} from "@/frontend/components/dashboard/dashboard-layout";
import { UnitTotals } from "@/frontend/components/dashboard/unit-totals";
import { showQty } from "@/frontend/components/products/stock-actions";
import { fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import {
  useCompanySummary,
  useDashboardSummary,
  type DashboardGodownSummary,
  type DashboardLowStockPreviewItem,
  type DashboardRecentDeductionItem,
  type DashboardRecentReceivedItem,
  type DashboardSummary,
  type WaitingSlipSummary,
} from "@/frontend/queries/dashboard";
import { useOldSlipCleanup } from "@/frontend/queries/slips";
import { formatBoxParts, formatHistoryQty, movementBeforeAfter } from "@/shared/boxes";
import { formatNumber } from "@/shared/catalog";

export { CompanyTable };

const LazyStockChart = dynamic(
  () => import("@/frontend/components/dashboard/stock-chart").then((m) => m.StockChart),
  { loading: () => <Skeleton className="h-56" />, ssr: false },
);

const LazyLowStockTree = dynamic(
  () => import("@/frontend/components/dashboard/low-stock-tree").then((m) => m.LowStockTree),
  { loading: () => <Skeleton className="h-44" />, ssr: false },
);

const LazySlipsFinalizationSection = dynamic(
  () => import("@/frontend/components/dashboard/slips-finalization-section").then((m) => m.SlipsFinalizationSection),
  { loading: () => <Skeleton className="h-56" />, ssr: false },
);

/**
 * Admin home: single-roundtrip aggregated summary on initial load, with heavy
 * detail panels (company chart, full low-stock tree, today's slips history)
 * dynamically loaded only when expanded by the user.
 */
export function AdminDashboard() {
  const summary = useDashboardSummary();
  const { prefs, toggleVisible, toggleCollapsed, moveSection, reset } = useDashboardLayout();
  const [customizing, setCustomizing] = useState(false);

  // Daily housekeeping runs deferred after initial summary load.
  useOldSlipCleanup(true);

  const d = summary.data;
  const damageWaiting = d?.pendingDamage ?? 0;

  const visibleSections = useMemo(
    () => prefs.order.filter((id) => !prefs.hidden.includes(id)),
    [prefs.order, prefs.hidden],
  );

  // Pair lowStock & waitingSlips side-by-side when adjacent in layout order.
  const rows = useMemo(() => {
    const out: DashboardSectionId[][] = [];
    for (let i = 0; i < visibleSections.length; i++) {
      const cur = visibleSections[i]!;
      const next = visibleSections[i + 1];
      if ((cur === "lowStock" && next === "waitingSlips") || (cur === "waitingSlips" && next === "lowStock")) {
        out.push([cur, next]);
        i++;
      } else {
        out.push([cur]);
      }
    }
    return out;
  }, [visibleSections]);

  const handleOpenCustomize = useCallback(() => setCustomizing(true), []);
  const handleCloseCustomize = useCallback(() => setCustomizing(false), []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="flex flex-col gap-6"
    >
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/70 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-muted">Live warehouse totals, godown breakdown, and recent stock movement.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <QuickLink href="/admin/inventory/add" icon={<PackagePlus className="size-4" aria-hidden />}>
            Add stock
          </QuickLink>
          <QuickLink href="/admin/slips/new" icon={<Plus className="size-4" aria-hidden />} variant="outline">
            Create slip
          </QuickLink>
          <Link
            href="/admin/reports?view=godown"
            className="inline-flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            <Warehouse className="size-4 text-muted" aria-hidden />
            Godown report
          </Link>
          <Link
            href="/admin/reports?view=low-stock"
            className="inline-flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            <BarChart3 className="size-4 text-muted" aria-hidden />
            Reports
          </Link>
          <Button variant="ghost" size="sm" className="h-10 gap-2 px-3" onClick={handleOpenCustomize}>
            <SlidersHorizontal className="size-4" aria-hidden />
            Customize
          </Button>
        </div>
      </header>

      {summary.isError && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {summary.error.message}
        </p>
      )}

      {damageWaiting > 0 && (
        <Link
          href="/admin/damage"
          className="flex items-center justify-between gap-3 rounded-card border border-danger/40 bg-danger-soft px-4 py-3 font-medium text-danger transition-colors hover:border-danger"
        >
          <span className="flex items-center gap-3">
            <AlertTriangle className="size-5 shrink-0" aria-hidden />
            {damageWaiting} damage report{damageWaiting === 1 ? "" : "s"} waiting for review
          </span>
          <span className="text-sm underline">Review</span>
        </Link>
      )}

      {visibleSections.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <p className="text-muted">All dashboard sections are currently hidden.</p>
          <Button variant="outline" onClick={reset}>
            Restore default layout
          </Button>
        </Card>
      ) : (
        rows.map((row) => {
          if (row.length === 2) {
            return (
              <div key={row.join("-")} className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
                {row.map((id) => (
                  <div key={id} className="min-w-0">
                    <DashboardSectionSwitch
                      id={id}
                      collapsed={prefs.collapsed.includes(id)}
                      onToggle={toggleCollapsed}
                      data={d}
                      pending={summary.isPending}
                      error={summary.isError ? summary.error.message : null}
                    />
                  </div>
                ))}
              </div>
            );
          }
          const id = row[0]!;
          return (
            <div key={id} className="min-w-0">
              <DashboardSectionSwitch
                id={id}
                collapsed={prefs.collapsed.includes(id)}
                onToggle={toggleCollapsed}
                data={d}
                pending={summary.isPending}
                error={summary.isError ? summary.error.message : null}
              />
            </div>
          );
        })
      )}

      <CustomizeLayoutDialog
        open={customizing}
        onClose={handleCloseCustomize}
        order={prefs.order}
        hidden={prefs.hidden}
        moveSection={moveSection}
        toggleVisible={toggleVisible}
        reset={reset}
      />
    </motion.div>
  );
}

const DashboardSectionSwitch = memo(function DashboardSectionSwitch({
  id,
  collapsed,
  onToggle,
  data,
  pending,
  error,
}: {
  id: DashboardSectionId;
  collapsed: boolean;
  onToggle: (id: DashboardSectionId) => void;
  data: DashboardSummary | undefined;
  pending: boolean;
  error: string | null;
}) {
  const handleToggle = useCallback(() => onToggle(id), [onToggle, id]);

  if (id === "kpis") {
    return <KpiSection data={data} />;
  }

  if (id === "godownSummary") {
    return (
      <DashboardCard
        title="Godown-wise stock summary"
        subtitle="Available stock separated by warehouse location"
        action={
          <Link href="/admin/reports?view=godown" className="text-sm font-medium text-primary hover:underline">
            Detailed report
          </Link>
        }
        collapsed={collapsed}
        onToggle={handleToggle}
      >
        <GodownSummaryGrid items={data?.godownSummary} pending={pending} error={error} />
      </DashboardCard>
    );
  }

  if (id === "recentActivity") {
    return (
      <DashboardCard
        title="Recent stock received & deductions"
        subtitle="Latest inbound receipts and loading-slip stock deductions"
        action={
          <Link href="/admin/ledger" className="text-sm font-medium text-primary hover:underline">
            Full stock history
          </Link>
        }
        collapsed={collapsed}
        onToggle={handleToggle}
      >
        <RecentActivityGrid
          received={data?.recentReceived}
          deductions={data?.recentDeductions}
          pending={pending}
          error={error}
        />
      </DashboardCard>
    );
  }

  if (id === "lowStock") {
    return (
      <DashboardCard
        title="Low-stock products"
        subtitle="Products at or below their alert level"
        badge={data?.lowStock ? <Badge tone="warning">{data.lowStock}</Badge> : undefined}
        action={
          <Link href="/admin/reports?view=low-stock" className="text-sm font-medium text-primary hover:underline">
            Low-stock report
          </Link>
        }
        collapsed={collapsed}
        onToggle={handleToggle}
      >
        <LowStockPreviewCard items={data?.topLowStock} totalCount={data?.lowStock ?? 0} pending={pending} error={error} />
      </DashboardCard>
    );
  }

  if (id === "waitingSlips") {
    return (
      <DashboardCard
        title="Slips waiting"
        badge={data?.waitingSlips ? <Badge tone="info">{data.waitingSlips}</Badge> : undefined}
        action={
          <Link href="/admin/slips" className="text-sm font-medium text-primary hover:underline">
            See all
          </Link>
        }
        collapsed={collapsed}
        onToggle={handleToggle}
      >
        <WaitingSlipsList items={data?.recentWaitingSlips} pending={pending} error={error} />
      </DashboardCard>
    );
  }

  if (id === "chart") {
    return (
      <DashboardCard
        title="Stock overview by company"
        subtitle={collapsed ? "Expand to load company chart and breakdown" : "Company stock in boxes, bags, pieces, and status split"}
        collapsed={collapsed}
        onToggle={handleToggle}
      >
        {!collapsed && <CompanyChartPanel />}
      </DashboardCard>
    );
  }

  return (
    <DashboardCard
      title="Today's slips & finalization summary"
      subtitle={collapsed ? "Expand to load today's slip breakdown and finalization history" : "Today's loading slips, admin finalization tracking, and 5-day history (IST)"}
      action={
        <Link href="/admin/slips" className="text-sm font-medium text-primary hover:underline">
          Manage slips
        </Link>
      }
      collapsed={collapsed}
      onToggle={handleToggle}
    >
      {!collapsed && <LazySlipsFinalizationSection />}
    </DashboardCard>
  );
});

const KpiSection = memo(function KpiSection({ data }: { data: DashboardSummary | undefined }) {
  const t = data?.inventoryTotals;
  const boxSummary = t ? formatBoxParts(t.totalBoxes, t.totalLoosePieces) || "0 boxes" : undefined;
  const secondaryUnits = useMemo(() => {
    if (!t) return undefined;
    const parts = [
      t.totalBags > 0 ? `${formatNumber(t.totalBags)} ${t.totalBags === 1 ? "bag" : "bags"}` : null,
      t.totalPieces > 0 ? `${formatNumber(t.totalPieces)} single pcs` : null,
      t.physicalSqft > 0 ? `${formatNumber(t.physicalSqft)} sq ft total` : null,
    ].filter(Boolean);
    return parts.join(" · ") || "Across all godowns";
  }, [t]);

  return (
    <section aria-label="Key metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat
        label="Total godown boxes"
        textValue={boxSummary}
        sublabel={secondaryUnits}
        href="/admin/reports?view=godown"
        icon={<Boxes className="size-5 text-primary" aria-hidden />}
      />
      <Stat
        label="Companies & products"
        textValue={data ? `${formatNumber(data.products)} tiles` : undefined}
        sublabel={
          data
            ? `${formatNumber(data.totalCompanies)} ${data.totalCompanies === 1 ? "company" : "companies"} · ${formatNumber(data.totalGodowns)} ${data.totalGodowns === 1 ? "godown" : "godowns"}`
            : undefined
        }
        href="/admin/inventory"
        icon={<Building2 className="size-5 text-primary" aria-hidden />}
      />
      <Stat
        label="Low-stock products"
        value={data?.lowStock}
        href="/admin/reports?view=low-stock"
        tone={data?.lowStock ? "warning" : undefined}
        sublabel={data?.lowStock ? "Click to open low-stock report" : "All stock healthy"}
        icon={<AlertTriangle className="size-5" aria-hidden />}
      />
      <Stat
        label="Slips waiting review"
        value={data?.waitingSlips}
        href="/admin/slips"
        tone={data?.waitingSlips ? "info" : undefined}
        sublabel={
          data
            ? `${formatNumber(data.finalizedToday)} finalized today`
            : undefined
        }
        icon={<CheckCircle2 className="size-5 text-success" aria-hidden />}
      />
    </section>
  );
});

const GodownSummaryGrid = memo(function GodownSummaryGrid({
  items,
  pending,
  error,
}: {
  items: DashboardGodownSummary[] | undefined;
  pending: boolean;
  error: string | null;
}) {
  if (pending) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    );
  }
  if (error) return <p className="text-danger">{error}</p>;
  if (!items || items.length === 0) return <p className="text-muted">No active godowns yet.</p>;

  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Godown stock summary">
      {items.map((g) => (
        <li key={g.godownId}>
          <Link
            href={`/admin/reports?view=godown&godown=${g.godownId}`}
            className="group flex h-full flex-col justify-between gap-2 rounded-control border border-border bg-surface-muted/20 p-3.5 transition-colors hover:border-primary hover:bg-info-soft/20 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 font-semibold text-foreground group-hover:text-primary">
                <Warehouse className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{g.godownName}</span>
              </span>
              <span className="shrink-0 text-xs text-muted tabular-nums">
                {formatNumber(g.productsCount)} {g.productsCount === 1 ? "tile" : "tiles"}
              </span>
            </div>
            <div className="text-base font-semibold text-foreground tabular-nums">
              <UnitTotals
                inline
                boxes={g.totalBoxes}
                loosePieces={g.totalLoosePieces}
                pieceOnly={g.totalPieces}
                bags={g.totalBags}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted tabular-nums">
              <span>{g.totalSqft > 0 ? `${formatNumber(g.totalSqft)} sq ft` : "Click for godown details"}</span>
              {g.damagedBoxes + g.damagedLoosePieces + g.damagedPieces + g.damagedBags > 0 && (
                <span className="font-medium text-danger">
                  Damaged:{" "}
                  <UnitTotals
                    inline
                    boxes={g.damagedBoxes}
                    loosePieces={g.damagedLoosePieces}
                    pieceOnly={g.damagedPieces}
                    bags={g.damagedBags}
                  />
                </span>
              )}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
});

const RecentActivityGrid = memo(function RecentActivityGrid({
  received,
  deductions,
  pending,
  error,
}: {
  received: DashboardRecentReceivedItem[] | undefined;
  deductions: DashboardRecentDeductionItem[] | undefined;
  pending: boolean;
  error: string | null;
}) {
  if (pending) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-44" />
        <Skeleton className="h-44" />
      </div>
    );
  }
  if (error) return <p className="text-danger">{error}</p>;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-control border border-border bg-surface-muted/15 p-3.5">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <PackagePlus className="size-4 text-success" aria-hidden />
            Recent stock received
          </h3>
          <Link href="/admin/ledger?kind=receipt" className="text-xs font-medium text-primary hover:underline">
            View receipts
          </Link>
        </div>
        {!received || received.length === 0 ? (
          <p className="py-4 text-sm text-muted">No stock receipts recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {received.map((r) => {
              const spec = { unit: r.unit, piecesPerBox: r.piecesPerBox };
              const { before, change, after } = movementBeforeAfter(r.qtyAfter, r.qtyChange);
              return (
                <li key={r.id} className="flex flex-col gap-1.5 py-2.5 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/products/${r.productId}`} className="break-words font-medium text-foreground hover:text-primary hover:underline">
                      {r.tileCode}
                    </Link>
                    <p className="text-xs text-muted">
                      {r.companyName} · {r.sizeLabel} · {r.godownName}
                    </p>
                    <p className="text-xs text-muted tabular-nums">
                      {fmtDateTime(r.createdAt)}
                      {r.createdByName ? ` · ${r.createdByName}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums sm:shrink-0 sm:block sm:text-right">
                    <span className="font-semibold text-success sm:block">
                      +{formatHistoryQty(Math.abs(change), spec)}
                    </span>
                    <span className="text-xs text-muted sm:block">
                      {formatHistoryQty(before, spec)} → {formatHistoryQty(after, spec)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="rounded-control border border-border bg-surface-muted/15 p-3.5">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <PackageMinus className="size-4 text-danger" aria-hidden />
            Recent stock deductions
          </h3>
          <Link href="/admin/ledger?kind=slip_finalize" className="text-xs font-medium text-primary hover:underline">
            View deductions
          </Link>
        </div>
        {!deductions || deductions.length === 0 ? (
          <p className="py-4 text-sm text-muted">No finalized slip deductions yet.</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {deductions.map((d) => {
              const spec = { unit: d.unit, piecesPerBox: d.piecesPerBox };
              const { before, change, after } = movementBeforeAfter(d.qtyAfter, -d.qtyDeducted);
              return (
                <li key={d.id} className="flex flex-col gap-1.5 py-2.5 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link href={`/admin/products/${d.productId}`} className="break-words font-medium text-foreground hover:text-primary hover:underline">
                        {d.tileCode}
                      </Link>
                      {d.slipId && d.slipNo && (
                        <Link href={`/admin/slips/${d.slipId}`} className="text-xs font-medium text-primary hover:underline">
                          ({d.slipNo})
                        </Link>
                      )}
                    </div>
                    <p className="text-xs text-muted">
                      {d.companyName} · {d.sizeLabel} · {d.godownName}
                      {d.customerName ? ` · ${d.customerName}` : ""}
                    </p>
                    <p className="text-xs text-muted tabular-nums">
                      {fmtDateTime(d.createdAt)}
                      {d.createdByName ? ` · ${d.createdByName}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums sm:shrink-0 sm:block sm:text-right">
                    <span className="font-semibold text-danger sm:block">
                      −{formatHistoryQty(Math.abs(change), spec)}
                    </span>
                    <span className="text-xs text-muted sm:block">
                      {formatHistoryQty(before, spec)} → {formatHistoryQty(after, spec)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
});

const LowStockPreviewCard = memo(function LowStockPreviewCard({
  items,
  totalCount,
  pending,
  error,
}: {
  items: DashboardLowStockPreviewItem[] | undefined;
  totalCount: number;
  pending: boolean;
  error: string | null;
}) {
  const [showFullTree, setShowFullTree] = useState(false);

  if (pending) return <Skeleton className="h-36" />;
  if (error) return <p className="text-danger">{error}</p>;
  if (!items || items.length === 0) {
    return <p className="py-4 text-muted">All active tiles are above their alert levels.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {!showFullTree ? (
        <>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label="Urgent low-stock products">
            {items.map((item) => {
              const out = item.totalQty <= 0;
              return (
                <li key={item.productId}>
                  <Link
                    href={`/admin/products/${item.productId}`}
                    className={cn(
                      "flex flex-col gap-1.5 rounded-control border p-2.5 text-sm transition-colors hover:border-primary hover:bg-info-soft/20 sm:flex-row sm:items-center sm:justify-between sm:gap-2",
                      out ? "border-danger/40 bg-danger-soft/20" : "border-border bg-surface",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold text-foreground">{item.tileCode}</p>
                      <p className="text-xs text-muted">
                        {item.companyName} · {item.sizeLabel}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums sm:shrink-0 sm:block sm:text-right">
                      <span className={cn("text-sm font-semibold sm:block", out ? "text-danger" : "text-warning")}>
                        {showQty(item.totalQty, item)}
                      </span>
                      <span className="text-xs text-muted sm:block">
                        alert ≤ {showQty(item.lowStockThreshold, item)}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted">
            <span>
              Showing {items.length} of {formatNumber(totalCount)} low-stock alerts
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setShowFullTree(true)}>
                Expand grouped tree
              </Button>
              <Link
                href="/admin/reports?view=low-stock"
                className="font-medium text-primary hover:underline"
              >
                Open custom box threshold report →
              </Link>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={() => setShowFullTree(false)}>
              Back to compact preview
            </Button>
          </div>
          <LazyLowStockTree />
        </div>
      )}
    </div>
  );
});

const CompanyChartPanel = memo(function CompanyChartPanel() {
  const summary = useCompanySummary(true);
  return <LazyStockChart rows={summary.data} pending={summary.isPending} error={summary.isError ? summary.error.message : null} />;
});

const WaitingSlipsList = memo(function WaitingSlipsList({
  items,
  pending,
  error,
}: {
  items: WaitingSlipSummary[] | undefined;
  pending: boolean;
  error: string | null;
}) {
  if (pending) return <Skeleton className="h-28" />;
  if (error) return <p className="text-danger">{error}</p>;
  if (!items || items.length === 0) return <p className="py-4 text-muted">Nothing waiting.</p>;
  return (
    <ul className="divide-y divide-border">
      {items.map((s) => (
        <li key={s.id}>
          <Link href={`/admin/slips/${s.id}`} className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:text-primary">
            <span>
              <span className="font-semibold">{s.slipNo}</span>
              <span className="block text-sm text-muted">
                {fmtDateTime(s.createdAt)}
                {s.createdByName ? ` · ${s.createdByName}` : ""}
              </span>
            </span>
            <span className="text-sm text-muted">
              {s.lineCount ? `${s.lineCount} lines` : s.hasAttachment ? "Uploaded photo — to review" : "No tiles yet"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
});

const CustomizeLayoutDialog = memo(function CustomizeLayoutDialog({
  open,
  onClose,
  order,
  hidden,
  moveSection,
  toggleVisible,
  reset,
}: {
  open: boolean;
  onClose: () => void;
  order: DashboardSectionId[];
  hidden: DashboardSectionId[];
  moveSection: (id: DashboardSectionId, delta: -1 | 1) => void;
  toggleVisible: (id: DashboardSectionId) => void;
  reset: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Customize dashboard"
      description="Choose which sections appear and reorder them to match your workflow."
      footer={
        <>
          <Button variant="ghost" onClick={reset}>
            <RotateCcw className="size-4" aria-hidden /> Reset default
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <ul className="flex flex-col gap-2">
        {order.map((id, idx) => {
          const meta = DASHBOARD_SECTIONS.find((s) => s.id === id);
          if (!meta) return null;
          const visible = !hidden.includes(id);
          return (
            <li key={id} className="flex items-center justify-between gap-3 rounded-control border border-border bg-surface-muted/30 p-3">
              <div className="min-w-0 flex-1">
                <p className={cn("font-medium", !visible && "text-muted line-through")}>{meta.label}</p>
                <p className="text-xs text-muted">{meta.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move ${meta.label} up`}
                  disabled={idx === 0}
                  onClick={() => moveSection(id, -1)}
                >
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Move ${meta.label} down`}
                  disabled={idx === order.length - 1}
                  onClick={() => moveSection(id, 1)}
                >
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button
                  variant={visible ? "outline" : "ghost"}
                  size="sm"
                  aria-pressed={visible}
                  onClick={() => toggleVisible(id)}
                >
                  {visible ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
                  {visible ? "Shown" : "Hidden"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
});

function DashboardCard({
  title,
  subtitle,
  badge,
  action,
  collapsed,
  onToggle,
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  action?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <Card className="h-full overflow-hidden transition-shadow hover:shadow-sm">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CardTitle>{title}</CardTitle>
            {badge}
          </div>
          {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {action}
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
            onClick={onToggle}
            className="rounded-control p-1.5 text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ChevronDown className={cn("size-4 transition-transform", collapsed && "-rotate-90")} aria-hidden />
          </button>
        </div>
      </CardHeader>
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <CardContent>{children}</CardContent>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
}

function QuickLink({
  href,
  icon,
  variant = "primary",
  children,
}: {
  href: string;
  icon: ReactNode;
  variant?: "primary" | "outline";
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-10 items-center gap-2 rounded-control px-4 text-sm font-medium transition-colors",
        variant === "primary"
          ? "bg-primary text-primary-foreground hover:bg-primary-hover"
          : "border border-border bg-surface text-foreground hover:bg-surface-muted",
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

function Stat({
  label,
  value,
  textValue,
  sublabel,
  href,
  icon,
  tone,
}: {
  label: string;
  value?: number;
  textValue?: string;
  sublabel?: string;
  href?: string;
  icon: ReactNode;
  tone?: "info" | "warning";
}) {
  const ready = textValue !== undefined || value !== undefined;
  const body = (
    <Card
      className={cn(
        "flex h-full flex-col justify-between gap-2 p-4 transition-all",
        href && "hover:-translate-y-0.5 hover:border-primary hover:shadow-sm",
        tone === "warning" && "border-warning/50 bg-warning-soft/40",
        tone === "info" && "border-primary/40 bg-info-soft/40",
      )}
    >
      <span className="flex items-center justify-between gap-2 text-sm text-muted">
        <span>{label}</span>
        {icon}
      </span>
      <div>
        {!ready ? (
          <Skeleton className="h-8 w-24" />
        ) : (
          <span className={cn("block font-semibold tracking-tight tabular-nums", textValue ? "text-2xl" : "text-3xl")}>
            {textValue ?? formatNumber(value!)}
          </span>
        )}
        {sublabel && <span className="mt-1 block text-xs text-muted tabular-nums">{sublabel}</span>}
      </div>
    </Card>
  );
  return href ? (
    <Link href={href} className="rounded-card focus-visible:outline-2 focus-visible:outline-ring">
      {body}
    </Link>
  ) : (
    body
  );
}
