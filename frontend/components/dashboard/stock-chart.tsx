"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import type { CompanySummary } from "@/frontend/queries/dashboard";
import { formatBoxParts } from "@/shared/boxes";
import { formatNumber } from "@/shared/catalog";

type ChartMetric = "boxes" | "bags" | "pieces" | "sqft";

const METRIC_LABEL: Record<ChartMetric, string> = {
  boxes: "Boxes",
  bags: "Bags",
  pieces: "Single pcs",
  sqft: "Sq. Ft.",
};

function metricValues(row: CompanySummary, metric: ChartMetric) {
  if (metric === "boxes") {
    return {
      godown: row.totalBoxes,
      display: row.displayBoxes,
      damaged: row.damagedBoxes,
      total: row.physicalBoxes,
      label: formatBoxParts(row.physicalBoxes, row.physicalLoosePieces) || "0 boxes",
    };
  }
  if (metric === "bags") {
    const total = row.physicalBags;
    return {
      godown: row.totalBags,
      display: row.displayBags,
      damaged: row.damagedBags,
      total,
      label: `${formatNumber(total)} ${total === 1 ? "bag" : "bags"}`,
    };
  }
  if (metric === "pieces") {
    const total = row.physicalPieces;
    return {
      godown: row.totalPieces,
      display: row.displayPieces,
      damaged: row.damagedPieces,
      total,
      label: `${formatNumber(total)} pcs`,
    };
  }
  return {
    godown: row.physicalSqft,
    display: 0,
    damaged: 0,
    total: row.physicalSqft,
    label: `${formatNumber(row.physicalSqft)} sq ft`,
  };
}

/**
 * Interactive SVG/CSS bar visualization comparing top companies and overall
 * godown/display/damaged breakdown. Uses existing design tokens with zero
 * third-party charting dependencies.
 */
export function StockChart({ rows, pending, error }: { rows: CompanySummary[] | undefined; pending: boolean; error: string | null }) {
  const [metric, setMetric] = useState<ChartMetric>("boxes");

  const availableMetrics = useMemo(() => {
    const list: ChartMetric[] = ["boxes"];
    if (!rows?.length) return list;
    if (rows.some((r) => r.physicalBags > 0)) list.push("bags");
    if (rows.some((r) => r.physicalPieces > 0)) list.push("pieces");
    if (rows.some((r) => r.physicalSqft > 0)) list.push("sqft");
    return list;
  }, [rows]);

  const activeMetric: ChartMetric = availableMetrics.includes(metric) ? metric : "boxes";

  const chartData = useMemo(() => {
    const items = (rows ?? [])
      .map((r) => ({ row: r, ...metricValues(r, activeMetric) }))
      .filter((x) => x.total > 0)
      .sort((a, b) => b.total - a.total);
    const totals = items.reduce(
      (acc, cur) => ({
        godown: acc.godown + cur.godown,
        display: acc.display + cur.display,
        damaged: acc.damaged + cur.damaged,
        total: acc.total + cur.total,
      }),
      { godown: 0, display: 0, damaged: 0, total: 0 },
    );
    const maxTotal = items[0]?.total ?? 0;
    return { top: items.slice(0, 8), hiddenCount: Math.max(0, items.length - 8), totals, maxTotal };
  }, [rows, activeMetric]);

  if (pending) return <Skeleton className="h-56" />;
  if (error) return <p className="text-danger">{error}</p>;
  if (!rows?.length || chartData.totals.total === 0) {
    return <p className="py-6 text-center text-muted">No stock recorded yet to chart.</p>;
  }

  const { totals, top, maxTotal, hiddenCount } = chartData;
  const denom = Math.max(totals.godown + totals.display + totals.damaged, 1);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Chart stock unit">
          {availableMetrics.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={activeMetric === m}
              onClick={() => setMetric(m)}
              className={cn(
                "h-9 rounded-control border px-3 text-sm font-medium transition-colors",
                activeMetric === m
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
              )}
            >
              {METRIC_LABEL[m]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-series-1" aria-hidden /> In godowns
          </span>
          {activeMetric !== "sqft" && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-series-2" aria-hidden /> On display
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-danger" aria-hidden /> Damaged
              </span>
            </>
          )}
        </div>
      </div>

      {activeMetric !== "sqft" && (
        <div className="rounded-control border border-border bg-surface-muted/40 p-3">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="font-medium text-foreground">Inventory health split ({METRIC_LABEL[activeMetric].toLowerCase()})</span>
            <span className="text-xs text-muted tabular-nums">
              Godowns {Math.round((totals.godown / denom) * 100)}% · Display {Math.round((totals.display / denom) * 100)}% · Damaged {Math.round((totals.damaged / denom) * 100)}%
            </span>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-surface-muted">
            {totals.godown > 0 && (
              <motion.div
                className="h-full bg-series-1"
                initial={{ width: 0 }}
                animate={{ width: `${(totals.godown / denom) * 100}%` }}
                transition={{ duration: 0.4, ease: "easeOut" }}
              />
            )}
            {totals.display > 0 && (
              <motion.div
                className="h-full bg-series-2"
                initial={{ width: 0 }}
                animate={{ width: `${(totals.display / denom) * 100}%` }}
                transition={{ duration: 0.4, ease: "easeOut" }}
              />
            )}
            {totals.damaged > 0 && (
              <motion.div
                className="h-full bg-danger"
                initial={{ width: 0 }}
                animate={{ width: `${(totals.damaged / denom) * 100}%` }}
                transition={{ duration: 0.4, ease: "easeOut" }}
              />
            )}
          </div>
        </div>
      )}

      <ul className="flex flex-col gap-3" aria-label={`Top companies by ${METRIC_LABEL[activeMetric]}`}>
        {top.map((item, idx) => {
          const barTotal = Math.max(item.godown + item.display + item.damaged, item.total);
          const scale = maxTotal > 0 ? Math.min(100, (barTotal / maxTotal) * 100) : 0;
          const gPct = barTotal > 0 ? (item.godown / barTotal) * scale : 0;
          const dPct = activeMetric !== "sqft" && barTotal > 0 ? (item.display / barTotal) * scale : 0;
          const dmgPct = activeMetric !== "sqft" && barTotal > 0 ? (item.damaged / barTotal) * scale : 0;

          return (
            <li key={item.row.companyId}>
              <Link
                href={`/admin/inventory?company=${item.row.companyId}`}
                className="group block rounded-control p-1.5 transition-colors hover:bg-surface-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-medium text-foreground group-hover:text-primary">{item.row.companyName}</span>
                  <span className="shrink-0 font-semibold text-foreground tabular-nums">{item.label}</span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  {gPct > 0 && (
                    <motion.div
                      className="h-full bg-series-1"
                      initial={{ width: 0 }}
                      animate={{ width: `${gPct}%` }}
                      transition={{ duration: 0.35, delay: idx * 0.03, ease: "easeOut" }}
                    />
                  )}
                  {dPct > 0 && (
                    <motion.div
                      className="h-full bg-series-2"
                      initial={{ width: 0 }}
                      animate={{ width: `${dPct}%` }}
                      transition={{ duration: 0.35, delay: idx * 0.03, ease: "easeOut" }}
                    />
                  )}
                  {dmgPct > 0 && (
                    <motion.div
                      className="h-full bg-danger"
                      initial={{ width: 0 }}
                      animate={{ width: `${dmgPct}%` }}
                      transition={{ duration: 0.35, delay: idx * 0.03, ease: "easeOut" }}
                    />
                  )}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {hiddenCount > 0 && (
        <p className="text-xs text-muted">
          Showing top 8 companies ·{" "}
          <Link href="/admin/reports" className="font-medium text-primary hover:underline">
            View all {rows.length} companies in Reports
          </Link>
        </p>
      )}
    </div>
  );
}
