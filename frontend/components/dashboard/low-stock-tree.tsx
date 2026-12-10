"use client";

import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { showQty } from "@/frontend/components/products/stock-actions";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { useLowStockAlerts } from "@/frontend/queries/dashboard";
import { groupLowStockAlerts } from "@/shared/catalog";
import { normalizeText } from "@/shared/normalize";

/**
 * Hierarchical low-stock alerts:
 *   1. Product size (2x2, 16x16, 20x20, ...)
 *   2. Company
 *   3. Individual tile (with stock & threshold formatted in full boxes + pcs / unit)
 */
export function LowStockTree() {
  const alerts = useLowStockAlerts();
  const [filter, setFilter] = useState("");
  const [openSizes, setOpenSizes] = useState<Set<string> | null>(null);
  const [openCompanies, setOpenCompanies] = useState<Set<string> | null>(null);

  const filteredGroups = useMemo(() => {
    const data = alerts.data;
    if (!data) return [];
    const term = normalizeText(filter);
    if (!term) return data.groups;
    const matched = data.items.filter(
      (item) =>
        normalizeText(item.sizeLabel).includes(term) ||
        normalizeText(item.companyName).includes(term) ||
        normalizeText(item.tileCode).includes(term),
    );
    return groupLowStockAlerts(matched);
  }, [alerts.data, filter]);

  const effectiveOpenSizes = useMemo(() => {
    if (filter.trim()) return new Set(filteredGroups.map((g) => g.sizeId));
    if (openSizes !== null) return openSizes;
    // By default open all if small, otherwise just the first size so the card stays scannable.
    const total = alerts.data?.items.length ?? 0;
    if (total <= 8) return new Set(filteredGroups.map((g) => g.sizeId));
    return filteredGroups[0] ? new Set([filteredGroups[0].sizeId]) : new Set<string>();
  }, [filter, openSizes, filteredGroups, alerts.data?.items.length]);

  const effectiveOpenCompanies = useMemo(() => {
    if (filter.trim()) {
      return new Set(filteredGroups.flatMap((g) => g.companies.map((c) => `${g.sizeId}:${c.companyId}`)));
    }
    if (openCompanies !== null) return openCompanies;
    const total = alerts.data?.items.length ?? 0;
    if (total <= 8) {
      return new Set(filteredGroups.flatMap((g) => g.companies.map((c) => `${g.sizeId}:${c.companyId}`)));
    }
    const firstSize = filteredGroups[0];
    const firstCompany = firstSize?.companies[0];
    return firstSize && firstCompany ? new Set([`${firstSize.sizeId}:${firstCompany.companyId}`]) : new Set<string>();
  }, [filter, openCompanies, filteredGroups, alerts.data?.items.length]);

  if (alerts.isPending) return <Skeleton className="h-36" />;
  if (alerts.isError) return <p className="text-danger">{alerts.error.message}</p>;
  if (alerts.data.items.length === 0) {
    return <p className="py-4 text-muted">No tile is below its alert level.</p>;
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
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            aria-label="Filter low stock alerts"
            className="h-9 pl-8 text-sm"
            placeholder="Filter size, company or tile..."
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

      {filteredGroups.length === 0 ? (
        <p className="py-3 text-sm text-muted">No low-stock tiles match &ldquo;{filter}&rdquo;.</p>
      ) : (
        <ul className="flex max-h-[30rem] flex-col gap-2 overflow-y-auto pr-1" aria-label="Low stock grouped by size and company">
          {filteredGroups.map((sizeGroup) => {
            const sizeOpen = effectiveOpenSizes.has(sizeGroup.sizeId);
            return (
              <li key={sizeGroup.sizeId} className="rounded-control border border-border bg-surface-muted/30">
                <button
                  type="button"
                  aria-expanded={sizeOpen}
                  onClick={() => toggleSize(sizeGroup.sizeId)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-surface-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="flex items-center gap-2 font-semibold text-foreground">
                    <ChevronRight className={cn("size-4 shrink-0 text-muted transition-transform", sizeOpen && "rotate-90")} aria-hidden />
                    <span>Size {sizeGroup.sizeLabel}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-muted">
                    <span>
                      {sizeGroup.companies.length} {sizeGroup.companies.length === 1 ? "company" : "companies"}
                    </span>
                    <Badge tone="warning">{sizeGroup.totalItems}</Badge>
                  </span>
                </button>

                {sizeOpen && (
                  <ul className="flex flex-col gap-1.5 border-t border-border bg-surface px-2 py-2">
                    {sizeGroup.companies.map((companyGroup) => {
                      const compKey = `${sizeGroup.sizeId}:${companyGroup.companyId}`;
                      const compOpen = effectiveOpenCompanies.has(compKey);
                      return (
                        <li key={compKey} className="rounded-control border border-border/70">
                          <div className="flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-surface-muted/50">
                            <button
                              type="button"
                              aria-expanded={compOpen}
                              onClick={() => toggleCompany(compKey)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              <ChevronRight className={cn("size-3.5 shrink-0 text-muted transition-transform", compOpen && "rotate-90")} aria-hidden />
                              <span className="truncate">{companyGroup.companyName}</span>
                            </button>
                            <div className="flex shrink-0 items-center gap-2">
                              <Link
                                href={`/admin/inventory?company=${companyGroup.companyId}&size=${sizeGroup.sizeId}&low=1`}
                                className="text-xs text-primary hover:underline"
                              >
                                View
                              </Link>
                              <Badge tone="neutral">{companyGroup.items.length}</Badge>
                            </div>
                          </div>

                          {compOpen && (
                            <ul className="divide-y divide-border/60 border-t border-border/60 bg-surface-muted/20">
                              {companyGroup.items.map((item) => (
                                <li key={item.productId}>
                                  <Link
                                    href={`/admin/products/${item.productId}`}
                                    className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-info-soft/40 hover:text-primary"
                                  >
                                    <span className="min-w-0 truncate font-semibold">{item.tileCode}</span>
                                    <span className="shrink-0 text-right tabular-nums">
                                      <span className="font-semibold text-warning">{showQty(item.totalQty, item)}</span>
                                      <span className="block text-xs text-muted">alert at {showQty(item.lowStockThreshold, item)}</span>
                                    </span>
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
