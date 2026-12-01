"use client";

import { PackagePlus, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { useProductBalances } from "@/frontend/queries/stock";
import { describeEquivalents, formatQuantity } from "@/shared/conversion";
import type { Product } from "@/shared/products";
import type { StockBalance } from "@/shared/stock";
import { AddStockDialog } from "./add-stock-dialog";

/** Stock for one product: total, per godown, per batch (incl. unbatched). */
export function StockPanel({ product, readOnly = false }: { product: Product; readOnly?: boolean }) {
  const online = useOnlineStatus();
  const balances = useProductBalances(product.id);
  const [adding, setAdding] = useState(false);

  const rows = balances.data;
  const byGodown = useMemo(() => {
    const groups = new Map<string, { name: string; total: number; rows: StockBalance[] }>();
    for (const b of rows ?? []) {
      const g = groups.get(b.godownId) ?? { name: b.godownName, total: 0, rows: [] as StockBalance[] };
      g.total += b.qtyMilli;
      g.rows.push(b);
      groups.set(b.godownId, g);
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const total = (rows ?? []).reduce((s, b) => s + b.qtyMilli, 0);
  const unit = product.units.primary;

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle className="flex items-center gap-2">
            Stock
            {product.lowStock && (
              <Badge tone="warning">
                <TriangleAlert className="size-3" aria-hidden /> Low stock
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            {product.minStockMilli > 0
              ? `Warning at or below ${formatQuantity(product.minStockMilli, unit)}.`
              : "No low-stock warning set."}
          </CardDescription>
        </div>
        {!readOnly && (
          <Button size="sm" onClick={() => setAdding(true)} disabled={!online || product.status !== "active"}>
            <PackagePlus className="size-4" aria-hidden /> Add stock
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {balances.isPending ? (
          <Skeleton className="h-24" />
        ) : balances.isError ? (
          <p className="text-sm text-danger">Could not load stock.</p>
        ) : (
          <>
            <div className="rounded-control bg-surface-muted px-4 py-3">
              <p className="text-xs text-muted">Total in all godowns</p>
              <p className="tabular text-2xl font-semibold">{formatQuantity(total, unit)}</p>
              {total > 0 && product.units.alternatives.length > 0 && (
                <p className="tabular text-sm text-muted">{describeEquivalents(total, product.units)}</p>
              )}
            </div>

            {byGodown.length === 0 ? (
              <p className="text-sm text-muted">{readOnly ? "No stock available." : "No stock recorded yet. Use “Add stock” to enter opening stock."}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted">
                      <th scope="col" className="py-2 pr-4 font-medium">Godown / batch</th>
                      <th scope="col" className="py-2 text-right font-medium">Available</th>
                    </tr>
                  </thead>
                  {byGodown.map((g) => (
                    <tbody key={g.name} className="border-b border-border last:border-0">
                      <tr>
                        <th scope="rowgroup" className="pt-3 pb-1 pr-4 text-left font-semibold">{g.name}</th>
                        <td className="tabular pt-3 pb-1 text-right font-semibold">{formatQuantity(g.total, unit)}</td>
                      </tr>
                      {g.rows.map((r) => (
                        <tr key={r.id} className="text-muted">
                          <td className="py-1 pr-4 pl-4">{r.batchCode ? `Batch ${r.batchCode}` : "No batch"}</td>
                          <td className="tabular py-1 text-right">{formatQuantity(r.qtyMilli, unit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </>
        )}
      </CardContent>

      {!readOnly && (
      <AddStockDialog
        product={product}
        open={adding}
        onClose={() => setAdding(false)}
        suggestOpening={(balances.data ?? []).length === 0}
      />
      )}
    </Card>
  );
}
