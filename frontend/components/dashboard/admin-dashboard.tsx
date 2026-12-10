"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Eye,
  EyeOff,
  PackagePlus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { CompanyTable, sumCompanies } from "@/frontend/components/dashboard/company-table";
import {
  DASHBOARD_SECTIONS,
  useDashboardLayout,
  type DashboardSectionId,
} from "@/frontend/components/dashboard/dashboard-layout";
import { LowStockTree } from "@/frontend/components/dashboard/low-stock-tree";
import { SlipsFinalizationSection } from "@/frontend/components/dashboard/slips-finalization-section";
import { StockChart } from "@/frontend/components/dashboard/stock-chart";
import { fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { useCompanySummary, useDashboardOverview, type WaitingSlipSummary } from "@/frontend/queries/dashboard";
import { useOldSlipCleanup } from "@/frontend/queries/slips";
import { formatBoxParts } from "@/shared/boxes";
import { formatNumber } from "@/shared/catalog";

export { CompanyTable };

/** Admin home: modern overview with box-level totals, charts, waiting slips, and enhanced hierarchical low-stock alerts. */
export function AdminDashboard() {
  const overview = useDashboardOverview();
  const summary = useCompanySummary();
  const { prefs, toggleVisible, toggleCollapsed, moveSection, reset } = useDashboardLayout();
  const [customizing, setCustomizing] = useState(false);

  // Daily housekeeping: slips older than 5 days lose their photo; old closed ones go.
  useOldSlipCleanup(true);

  const o = overview.data;
  const damageWaiting = o?.pendingDamage ?? 0;
  const totals = useMemo(() => sumCompanies(summary.data ?? []), [summary.data]);

  const visibleSections = prefs.order.filter((id) => !prefs.hidden.includes(id));

  // Pair chart & waitingSlips side-by-side when adjacent in the user's layout order.
  const rows: DashboardSectionId[][] = [];
  for (let i = 0; i < visibleSections.length; i++) {
    const cur = visibleSections[i]!;
    const next = visibleSections[i + 1];
    if ((cur === "chart" && next === "waitingSlips") || (cur === "waitingSlips" && next === "chart")) {
      rows.push([cur, next]);
      i++;
    } else {
      rows.push([cur]);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="flex flex-col gap-6"
    >
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/70 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-muted">Live warehouse overview, box stock, and pending reviews.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <QuickLink href="/admin/inventory/add" icon={<PackagePlus className="size-4" aria-hidden />}>
            Add stock
          </QuickLink>
          <QuickLink href="/admin/slips/new" icon={<Plus className="size-4" aria-hidden />} variant="outline">
            Create slip
          </QuickLink>
          <Link
            href="/admin/reports"
            className="inline-flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            <BarChart3 className="size-4 text-muted" aria-hidden />
            Reports
          </Link>
          <Button variant="ghost" size="sm" className="h-10 gap-2 px-3" onClick={() => setCustomizing(true)}>
            <SlidersHorizontal className="size-4" aria-hidden />
            Customize
          </Button>
        </div>
      </header>

      {overview.isError && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {overview.error.message}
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
            const firstIsChart = row[0] === "chart";
            return (
              <div
                key={row.join("-")}
                className={cn("grid gap-5", firstIsChart ? "lg:grid-cols-[1.45fr_1fr]" : "lg:grid-cols-[1fr_1.45fr]")}
              >
                {row.map((id) => (
                  <div key={id} className="min-w-0">
                    {renderSection(id)}
                  </div>
                ))}
              </div>
            );
          }
          const id = row[0]!;
          return (
            <div key={id} className="min-w-0">
              {renderSection(id)}
            </div>
          );
        })
      )}

      <Dialog
        open={customizing}
        onClose={() => setCustomizing(false)}
        title="Customize dashboard"
        description="Choose which sections appear and reorder them to match your workflow."
        footer={
          <>
            <Button variant="ghost" onClick={reset}>
              <RotateCcw className="size-4" aria-hidden /> Reset default
            </Button>
            <Button onClick={() => setCustomizing(false)}>Done</Button>
          </>
        }
      >
        <ul className="flex flex-col gap-2">
          {prefs.order.map((id, idx) => {
            const meta = DASHBOARD_SECTIONS.find((s) => s.id === id)!;
            const visible = !prefs.hidden.includes(id);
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
                    disabled={idx === prefs.order.length - 1}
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
    </motion.div>
  );

  function renderSection(id: DashboardSectionId) {
    const collapsed = prefs.collapsed.includes(id);
    if (id === "kpis") {
      const boxSummary = summary.data ? formatBoxParts(totals.totalBoxes, totals.totalLoosePieces) || "0 boxes" : undefined;
      const secondaryUnits = summary.data
        ? [
            totals.totalBags > 0 ? `${formatNumber(totals.totalBags)} ${totals.totalBags === 1 ? "bag" : "bags"}` : null,
            totals.totalPieces > 0 ? `${formatNumber(totals.totalPieces)} single pcs` : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : "";
      return (
        <section aria-label="Key metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Godown stock"
            textValue={boxSummary}
            sublabel={secondaryUnits || (o ? `${formatNumber(o.products)} active tiles` : undefined)}
            href="/admin/inventory"
            icon={<Boxes className="size-5 text-primary" aria-hidden />}
          />
          <Stat
            label="Slips waiting review"
            value={o?.waitingSlips}
            href="/admin/slips"
            tone={o?.waitingSlips ? "info" : undefined}
            sublabel={o?.waitingSlips ? "Ready to review & finalize" : "Queue is clear"}
            icon={<ClipboardList className="size-5" aria-hidden />}
          />
          <Stat
            label="Tiles low on stock"
            value={o?.lowStock}
            href="/admin/inventory?low=1"
            tone={o?.lowStock ? "warning" : undefined}
            sublabel={o?.lowStock ? "Grouped by size below" : "All stock healthy"}
            icon={<AlertTriangle className="size-5" aria-hidden />}
          />
          <Stat
            label="Slips finalized today"
            value={o?.finalizedToday}
            sublabel={o ? `${formatNumber(o.products)} tiles in use` : undefined}
            icon={<CheckCircle2 className="size-5 text-success" aria-hidden />}
          />
        </section>
      );
    }

    if (id === "chart") {
      return (
        <DashboardCard
          title="Stock overview"
          subtitle="Company stock in full boxes, bags, single pieces, and status split"
          collapsed={collapsed}
          onToggle={() => toggleCollapsed("chart")}
        >
          <StockChart rows={summary.data} pending={summary.isPending} error={summary.isError ? summary.error.message : null} />
        </DashboardCard>
      );
    }

    if (id === "waitingSlips") {
      return (
        <DashboardCard
          title="Slips waiting"
          badge={o?.waitingSlips ? <Badge tone="info">{o.waitingSlips}</Badge> : undefined}
          action={
            <Link href="/admin/slips" className="text-sm font-medium text-primary hover:underline">
              See all
            </Link>
          }
          collapsed={collapsed}
          onToggle={() => toggleCollapsed("waitingSlips")}
        >
          <WaitingSlipsList items={o?.recentWaitingSlips} pending={overview.isPending} error={overview.isError ? overview.error.message : null} />
        </DashboardCard>
      );
    }

    if (id === "slipsActivity") {
      return (
        <DashboardCard
          title="Today's slips & finalization summary"
          subtitle="Today's loading slips, admin finalization tracking, godown deductions, and permanent audit history (IST)"
          action={
            <Link href="/admin/slips" className="text-sm font-medium text-primary hover:underline">
              Manage slips
            </Link>
          }
          collapsed={collapsed}
          onToggle={() => toggleCollapsed("slipsActivity")}
        >
          <SlipsFinalizationSection />
        </DashboardCard>
      );
    }

    return (
      <DashboardCard
        title="Low stock alerts"
        subtitle="Organized by Size → Company → Tile with stock vs alert level"
        badge={o?.lowStock ? <Badge tone="warning">{o.lowStock}</Badge> : undefined}
        action={
          <Link href="/admin/inventory?low=1" className="text-sm font-medium text-primary hover:underline">
            See all in Inventory
          </Link>
        }
        collapsed={collapsed}
        onToggle={() => toggleCollapsed("lowStock")}
      >
        <LowStockTree />
      </DashboardCard>
    );
  }
}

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

function WaitingSlipsList({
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
  if (!items || items.length === 0) return <p className="py-4 text-muted">Nothing waiting. 🎉</p>;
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
            <span className="text-sm text-muted">{s.lineCount ? `${s.lineCount} lines` : s.hasAttachment ? "Uploaded photo — to review" : "No tiles yet"}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
