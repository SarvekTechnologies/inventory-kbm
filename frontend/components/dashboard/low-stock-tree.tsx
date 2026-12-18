"use client";

import { AlertOctagon, AlertTriangle, ArrowUpRight, ChevronRight, Layers, Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { showQty } from "@/frontend/components/products/stock-actions";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { useLowStockAlerts } from "@/frontend/queries/dashboard";
import { groupLowStockAlerts, type LowStockAlertItem } from "@/shared/catalog";
import { normalizeText } from "@/shared/normalize";

type SeverityFilter = "all" | "out" | "low";

function stockRatio(item: LowStockAlertItem): number {
  if (item.lowStockThreshold <= 0) return item.totalQty > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((item.totalQty / item.lowStockThreshold) * 100)));
}

/**
 * Hierarchical low-stock alerts:
 *   1. Product size (2x2, 16x16, 20x20, ...)
 *   2. Company
 *   3. Individual tile cards with stock vs alert level, visual progress bar, and shortfall.
 */
export function LowStockTree() {
  const alerts = useLowStockAlerts();
  const [filter, setFilter] = useState("");
  const [severity, setSeverity] = useState<SeverityFilter>("all");
  const [openSizes, setOpenSizes] = useState<Set<string> | null>(null);
  const [openCompanies, setOpenCompanies] = useState<Set<string> | null>(null);

  const summary = useMemo(() => {
    const items = alerts.data?.items ?? [];
    const outOfStock = items.filter((i) => i.totalQty <= 0).length;
    const lowOnly = items.length - outOfStock;
    const sizeCount = alerts.data?.groups.length ?? 0;
    const companyCount = new Set(items.map((i) => i.companyId)).size;
    return { total: items.length, outOfStock, lowOnly, sizeCount, companyCount };
  }, [alerts.data]);

  const filteredGroups = useMemo(() => {
    const data = alerts.data;
    if (!data) return [];
    const term = normalizeText(filter);
    const matched = data.items.filter((item) => {
      if (severity === "out" && item.totalQty > 0) return false;
      if (severity === "low" && item.totalQty <= 0) return false;
      if (!term) return true;
      return (
        normalizeText(item.sizeLabel).includes(term) ||
        normalizeText(item.companyName).includes(term) ||
        normalizeText(item.tileCode).includes(term)
      );
    });
    return groupLowStockAlerts(matched);
  }, [alerts.data, filter, severity]);

  const effectiveOpenSizes = useMemo(() => {
    if (filter.trim() || severity !== "all") return new Set(filteredGroups.map((g) => g.sizeId));
    if (openSizes !== null) return openSizes;
    const total = alerts.data?.items.length ?? 0;
    if (total <= 12) return new Set(filteredGroups.map((g) => g.sizeId));
    return filteredGroups[0] ? new Set([filteredGroups[0].sizeId]) : new Set<string>();
  }, [filter, severity, openSizes, filteredGroups, alerts.data?.items.length]);

  const effectiveOpenCompanies = useMemo(() => {
    if (filter.trim() || severity !== "all") {
      return new Set(filteredGroups.flatMap((g) => g.companies.map((c) => `${g.sizeId}:${c.companyId}`)));
    }
    if (openCompanies !== null) return openCompanies;
    const total = alerts.data?.items.length ?? 0;
    if (total <= 12) {
      return new Set(filteredGroups.flatMap((g) => g.companies.map((c) => `${g.sizeId}:${c.companyId}`)));
    }
    // Open every company inside the first expanded size so tiles are visible right away.
    const firstSize = filteredGroups[0];
    return firstSize ? new Set(firstSize.companies.map((c) => `${firstSize.sizeId}:${c.companyId}`)) : new Set<string>();
  }, [filter, severity, openCompanies, filteredGroups, alerts.data?.items.length]);

  if (alerts.isPending) return <Skeleton className="h-44" />;
  if (alerts.isError) return <p className="text-danger">{alerts.error.message}</p>;
  if (alerts.data.items.length === 0) {
    return <p className="py-6 text-center text-muted">All active tiles are above their low-stock alert levels. 🎉</p>;
  }

  const toggleSize = (sizeId: string) => {
    const next = new Set(effectiveOpenSizes);
    if (next.has(sizeId)) next.delete(sizeId);
    else next.add(sizeId);
    setOpenSizes(next);
  };

  const toggleCompany = (key: string) => {
    const next = new Set(effectiveOpenCompanies);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpenCompanies(next);
  };

  const expandAll = () => {
    setOpenSizes(new Set(filteredGroups.map((g) => g.sizeId)));
    setOpenCompanies(new Set(filteredGroups.flatMap((g) => g.companies.map((c) => `${g.sizeId}:${c.companyId}`))));
  };

  const collapseAll = () => {
    setOpenSizes(new Set());
    setOpenCompanies(new Set());
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Top summary chips + search + expand controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter low stock by severity">
          {(
            [
              { id: "all" as const, label: `All (${summary.total})` },
              { id: "out" as const, label: `Out of stock (${summary.outOfStock})`, danger: summary.outOfStock > 0 },
              { id: "low" as const, label: `Low (${summary.lowOnly})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={severity === tab.id}
              onClick={() => setSeverity(tab.id)}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-control border px-3 text-sm font-medium transition-colors",
                severity === tab.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
              )}
            >
              {"danger" in tab && tab.danger && severity !== tab.id && <span className="size-2 rounded-full bg-danger" aria-hidden />}
              {tab.label}
            </button>
          ))}
          <span className="ml-1 hidden text-xs text-muted sm:inline">
            across {summary.sizeCount} {summary.sizeCount === 1 ? "size" : "sizes"} · {summary.companyCount}{" "}
            {summary.companyCount === 1 ? "company" : "companies"}
          </span>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <div className="relative min-w-52 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Filter low stock alerts"
              className="h-9 pl-8 text-sm"
              placeholder="Search size, company or tile..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={expandAll}>
              Expand all
            </Button>
            <Button variant="ghost" size="sm" onClick={collapseAll}>
              Collapse all
            </Button>
          </div>
        </div>
      </div>

      {filteredGroups.length === 0 ? (
        <p className="rounded-control border border-dashed border-border py-6 text-center text-sm text-muted">
          No low-stock tiles match the current filter.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Low stock grouped by size and company">
          {filteredGroups.map((sizeGroup) => {
            const sizeOpen = effectiveOpenSizes.has(sizeGroup.sizeId);
            const sizeOutCount = sizeGroup.companies.reduce(
              (n, c) => n + c.items.filter((i) => i.totalQty <= 0).length,
              0,
            );
            return (
              <li key={sizeGroup.sizeId} className="overflow-hidden rounded-card border border-border bg-surface">
                <button
                  type="button"
                  aria-expanded={sizeOpen}
                  onClick={() => toggleSize(sizeGroup.sizeId)}
                  className="flex w-full flex-wrap items-center justify-between gap-3 bg-surface-muted/35 px-4 py-3 text-left transition-colors hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="flex items-center gap-2.5 font-semibold text-foreground">
                    <ChevronRight className={cn("size-4 shrink-0 text-muted transition-transform", sizeOpen && "rotate-90")} aria-hidden />
                    <Layers className="size-4 shrink-0 text-primary" aria-hidden />
                    <span className="text-base">Size {sizeGroup.sizeLabel}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span>
                      {sizeGroup.companies.length} {sizeGroup.companies.length === 1 ? "company" : "companies"}
                    </span>
                    {sizeOutCount > 0 && <Badge tone="danger">{sizeOutCount} out of stock</Badge>}
                    <Badge tone="warning">{sizeGroup.totalItems} alert{sizeGroup.totalItems === 1 ? "" : "s"}</Badge>
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {sizeOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className="overflow-hidden"
                    >
                      <ul className="flex flex-col gap-2.5 border-t border-border p-3">
                        {sizeGroup.companies.map((companyGroup) => {
                          const compKey = `${sizeGroup.sizeId}:${companyGroup.companyId}`;
                          const compOpen = effectiveOpenCompanies.has(compKey);
                          const compOutCount = companyGroup.items.filter((i) => i.totalQty <= 0).length;
                          return (
                            <li key={compKey} className="overflow-hidden rounded-control border border-border/80 bg-surface-muted/15">
                              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 hover:bg-surface-muted/40">
                                <button
                                  type="button"
                                  aria-expanded={compOpen}
                                  onClick={() => toggleCompany(compKey)}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                >
                                  <ChevronRight className={cn("size-4 shrink-0 text-muted transition-transform", compOpen && "rotate-90")} aria-hidden />
                                  <span className="truncate">{companyGroup.companyName}</span>
                                </button>
                                <div className="flex shrink-0 items-center gap-2">
                                  {compOutCount > 0 && <Badge tone="danger">{compOutCount} empty</Badge>}
                                  <Badge tone="neutral">{companyGroup.items.length} tile{companyGroup.items.length === 1 ? "" : "s"}</Badge>
                                  <Link
                                    href={`/admin/inventory?company=${companyGroup.companyId}&size=${sizeGroup.sizeId}&low=1`}
                                    className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-xs font-medium text-primary hover:bg-info-soft/50"
                                  >
                                    Open list <ArrowUpRight className="size-3.5" aria-hidden />
                                  </Link>
                                </div>
                              </div>

                              {compOpen && (
                                <ul className="grid grid-cols-1 gap-2 border-t border-border/70 bg-surface p-2.5 md:grid-cols-2 xl:grid-cols-3">
                                  {companyGroup.items.map((item) => {
                                    const out = item.totalQty <= 0;
                                    const pct = stockRatio(item);
                                    const short = Math.max(0, item.lowStockThreshold - item.totalQty);
                                    return (
                                      <li key={item.productId}>
                                        <Link
                                          href={`/admin/products/${item.productId}`}
                                          className={cn(
                                            "group flex h-full flex-col justify-between gap-2.5 rounded-control border p-3 transition-all hover:border-primary hover:bg-info-soft/20 focus-visible:outline-2 focus-visible:outline-ring",
                                            out ? "border-danger/40 bg-danger-soft/20" : "border-border bg-surface",
                                          )}
                                        >
                                          <div className="flex flex-wrap items-start justify-between gap-2">
                                            <span className="min-w-0 break-words text-sm font-semibold text-foreground group-hover:text-primary">
                                              {item.tileCode}
                                            </span>
                                            <Badge tone={out ? "danger" : "warning"}>
                                              {out ? (
                                                <>
                                                  <AlertOctagon className="size-3" aria-hidden /> Out of stock
                                                </>
                                              ) : (
                                                <>
                                                  <AlertTriangle className="size-3" aria-hidden /> {pct}%
                                                </>
                                              )}
                                            </Badge>
                                          </div>

                                          <div>
                                            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                              <span className={cn("text-sm font-semibold", out ? "text-danger" : "text-warning")}>
                                                {showQty(item.totalQty, item)}
                                              </span>
                                              <span className="text-muted">alert at {showQty(item.lowStockThreshold, item)}</span>
                                            </div>
                                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                                              <div
                                                className={cn("h-full rounded-full transition-all", out || pct <= 25 ? "bg-danger" : "bg-warning")}
                                                style={{ width: `${Math.max(out ? 0 : 6, pct)}%` }}
                                              />
                                            </div>
                                          </div>

                                          <div className="flex items-center justify-between text-xs text-muted tabular-nums">
                                            <span>{short > 0 ? `Need ${showQty(short, item)}` : "At alert threshold"}</span>
                                            <span className="font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
                                              Restock →
                                            </span>
                                          </div>
                                        </Link>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
