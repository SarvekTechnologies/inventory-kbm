"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { UnitTotals } from "@/frontend/components/dashboard/unit-totals";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { useCompanySummary, type CompanySummary } from "@/frontend/queries/dashboard";
import { formatNumber } from "@/shared/catalog";
import { compareNatural, normalizeText } from "@/shared/normalize";

type SortKey = "name" | "boxes" | "low" | "products";

export function CompanyTableBody({ showTitle = true }: { showTitle?: boolean }) {
  const summary = useCompanySummary();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("name");

  const filtered = useMemo(() => {
    const rows = summary.data ?? [];
    const term = normalizeText(search);
    const matching = term ? rows.filter((r) => normalizeText(r.companyName).includes(term)) : rows;
    return [...matching].sort((a, b) => {
      if (sort === "boxes") return b.physicalBoxes - a.physicalBoxes || b.physicalLoosePieces - a.physicalLoosePieces || compareNatural(a.companyName, b.companyName);
      if (sort === "low") return b.lowStock - a.lowStock || compareNatural(a.companyName, b.companyName);
      if (sort === "products") return b.products - a.products || compareNatural(a.companyName, b.companyName);
      return compareNatural(a.companyName, b.companyName);
    });
  }, [summary.data, search, sort]);

  const totals = useMemo(() => sumCompanies(filtered), [filtered]);

  if (summary.isPending) return <Skeleton className="h-36" />;
  if (summary.isError) return <p className="text-danger">{summary.error.message}</p>;
  if (summary.data.length === 0) return <p className="text-muted">No companies yet.</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {showTitle && <span className="text-sm text-muted">{filtered.length} {filtered.length === 1 ? "company" : "companies"}</span>}
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <div className="relative min-w-44 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Filter companies"
              className="h-9 pl-8 text-sm"
              placeholder="Filter companies..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select aria-label="Sort companies" className="h-9 w-auto text-sm" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="name">Sort: Name</option>
            <option value="boxes">Sort: Most boxes</option>
            <option value="low">Sort: Most low stock</option>
            <option value="products">Sort: Most tiles</option>
          </Select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="py-4 text-sm text-muted">No companies match &ldquo;{search}&rdquo;.</p>
      ) : (
        <>
          {/* Desktop & tablet table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted">
                <tr>
                  <th className="py-2 pr-3 font-medium">Company</th>
                  <th className="py-2 pr-3 text-right font-medium">Tiles</th>
                  <th className="py-2 pr-3 text-right font-medium">Low stock</th>
                  <th className="py-2 pr-3 text-right font-medium">In godowns</th>
                  <th className="py-2 pr-3 text-right font-medium">Damaged</th>
                  <th className="py-2 pr-3 text-right font-medium">On display</th>
                  <th className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 text-right font-medium">Sq. Ft. (info)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((r) => (
                  <tr key={r.companyId} className="hover:bg-surface-muted/40">
                    <td className="py-2.5 pr-3">
                      <Link href={`/admin/inventory?company=${r.companyId}`} className="font-medium hover:text-primary hover:underline">
                        {r.companyName}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(r.products)}</td>
                    <td className={cn("py-2.5 pr-3 text-right tabular-nums", r.lowStock > 0 && "font-semibold text-warning")}>{formatNumber(r.lowStock)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      <UnitTotals boxes={r.totalBoxes} loosePieces={r.totalLoosePieces} pieceOnly={r.totalPieces} bags={r.totalBags} />
                    </td>
                    <td className={cn("py-2.5 pr-3 text-right tabular-nums", r.damagedBoxes + r.damagedLoosePieces + r.damagedPieces + r.damagedBags > 0 && "font-semibold text-danger")}>
                      <UnitTotals boxes={r.damagedBoxes} loosePieces={r.damagedLoosePieces} pieceOnly={r.damagedPieces} bags={r.damagedBags} />
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      <UnitTotals boxes={r.displayBoxes} loosePieces={r.displayLoosePieces} pieceOnly={r.displayPieces} bags={r.displayBags} />
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                      <UnitTotals boxes={r.physicalBoxes} loosePieces={r.physicalLoosePieces} pieceOnly={r.physicalPieces} bags={r.physicalBags} />
                    </td>
                    <td className="py-2.5 text-right text-muted tabular-nums">{r.physicalSqft ? formatNumber(r.physicalSqft) : "—"}</td>
                  </tr>
                ))}
              </tbody>
              {filtered.length > 1 && (
                <tfoot className="border-t-2 border-border bg-surface-muted/40 font-semibold">
                  <tr>
                    <td className="py-2.5 pr-3">All shown ({filtered.length})</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(totals.products)}</td>
                    <td className={cn("py-2.5 pr-3 text-right tabular-nums", totals.lowStock > 0 && "text-warning")}>{formatNumber(totals.lowStock)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      <UnitTotals boxes={totals.totalBoxes} loosePieces={totals.totalLoosePieces} pieceOnly={totals.totalPieces} bags={totals.totalBags} />
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      <UnitTotals boxes={totals.damagedBoxes} loosePieces={totals.damagedLoosePieces} pieceOnly={totals.damagedPieces} bags={totals.damagedBags} />
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      <UnitTotals boxes={totals.displayBoxes} loosePieces={totals.displayLoosePieces} pieceOnly={totals.displayPieces} bags={totals.displayBags} />
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      <UnitTotals boxes={totals.physicalBoxes} loosePieces={totals.physicalLoosePieces} pieceOnly={totals.physicalPieces} bags={totals.physicalBags} />
                    </td>
                    <td className="py-2.5 text-right text-muted tabular-nums">{totals.physicalSqft ? formatNumber(totals.physicalSqft) : "—"}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Mobile card breakdown */}
          <ul className="flex flex-col gap-2.5 md:hidden" aria-label="Stock by company">
            {filtered.map((r) => (
              <li key={r.companyId} className="rounded-control border border-border bg-surface-muted/20 p-3">
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <Link href={`/admin/inventory?company=${r.companyId}`} className="font-semibold text-foreground hover:text-primary hover:underline">
                    {r.companyName}
                  </Link>
                  <span className="text-xs text-muted tabular-nums">
                    {formatNumber(r.products)} tiles
                    {r.lowStock > 0 ? <span className="ml-2 font-semibold text-warning">· {formatNumber(r.lowStock)} low</span> : null}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                  <div>
                    <dt className="text-xs text-muted">In godowns</dt>
                    <dd className="font-medium tabular-nums">
                      <UnitTotals inline boxes={r.totalBoxes} loosePieces={r.totalLoosePieces} pieceOnly={r.totalPieces} bags={r.totalBags} />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Total</dt>
                    <dd className="font-semibold tabular-nums">
                      <UnitTotals inline boxes={r.physicalBoxes} loosePieces={r.physicalLoosePieces} pieceOnly={r.physicalPieces} bags={r.physicalBags} />
                    </dd>
                  </div>
                  {(r.displayBoxes + r.displayLoosePieces + r.displayPieces + r.displayBags > 0) && (
                    <div>
                      <dt className="text-xs text-muted">On display</dt>
                      <dd className="tabular-nums">
                        <UnitTotals inline boxes={r.displayBoxes} loosePieces={r.displayLoosePieces} pieceOnly={r.displayPieces} bags={r.displayBags} />
                      </dd>
                    </div>
                  )}
                  {(r.damagedBoxes + r.damagedLoosePieces + r.damagedPieces + r.damagedBags > 0) && (
                    <div>
                      <dt className="text-xs text-muted">Damaged</dt>
                      <dd className="font-medium text-danger tabular-nums">
                        <UnitTotals inline boxes={r.damagedBoxes} loosePieces={r.damagedLoosePieces} pieceOnly={r.damagedPieces} bags={r.damagedBags} />
                      </dd>
                    </div>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function sumCompanies(rows: readonly CompanySummary[]) {
  return rows.reduce(
    (acc, r) => ({
      products: acc.products + r.products,
      lowStock: acc.lowStock + r.lowStock,
      totalBoxes: acc.totalBoxes + r.totalBoxes,
      totalLoosePieces: acc.totalLoosePieces + r.totalLoosePieces,
      displayBoxes: acc.displayBoxes + r.displayBoxes,
      displayLoosePieces: acc.displayLoosePieces + r.displayLoosePieces,
      damagedBoxes: acc.damagedBoxes + r.damagedBoxes,
      damagedLoosePieces: acc.damagedLoosePieces + r.damagedLoosePieces,
      physicalBoxes: acc.physicalBoxes + r.physicalBoxes,
      physicalLoosePieces: acc.physicalLoosePieces + r.physicalLoosePieces,
      totalPieces: acc.totalPieces + r.totalPieces,
      displayPieces: acc.displayPieces + r.displayPieces,
      damagedPieces: acc.damagedPieces + r.damagedPieces,
      physicalPieces: acc.physicalPieces + r.physicalPieces,
      totalBags: acc.totalBags + r.totalBags,
      displayBags: acc.displayBags + r.displayBags,
      damagedBags: acc.damagedBags + r.damagedBags,
      physicalBags: acc.physicalBags + r.physicalBags,
      physicalSqft: Math.round((acc.physicalSqft + r.physicalSqft) * 1000) / 1000,
    }),
    {
      products: 0,
      lowStock: 0,
      totalBoxes: 0,
      totalLoosePieces: 0,
      displayBoxes: 0,
      displayLoosePieces: 0,
      damagedBoxes: 0,
      damagedLoosePieces: 0,
      physicalBoxes: 0,
      physicalLoosePieces: 0,
      totalPieces: 0,
      displayPieces: 0,
      damagedPieces: 0,
      physicalPieces: 0,
      totalBags: 0,
      displayBags: 0,
      damagedBags: 0,
      physicalBags: 0,
      physicalSqft: 0,
    },
  );
}

export function CompanyTable() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stock by company</CardTitle>
      </CardHeader>
      <CardContent>
        <CompanyTableBody showTitle={false} />
      </CardContent>
    </Card>
  );
}
