"use client";

import { ArrowDownLeft, ArrowUpRight, Boxes, ClipboardList, History, PackageMinus, PackagePlus, Warehouse } from "lucide-react";
import Link from "next/link";
import { memo, useState } from "react";
import { showQty } from "@/frontend/components/products/stock-actions";
import { fmtDateTime, SlipStatusBadge } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import {
  useProductStockActivity,
  useProductStockMovements,
  type ProductMovementFilter,
  type ProductRow,
} from "@/frontend/queries/inventory";
import { MOVEMENT_LABEL } from "@/frontend/queries/stock";
import { formatNumber, formatQty } from "@/shared/catalog";

interface ProductActivityPanelProps {
  product: Pick<ProductRow, "id" | "tileCode" | "unit" | "piecesPerBox" | "totalQty" | "displayTotal" | "damagedTotal">;
  initialGodownId?: string;
  compact?: boolean;
}

const TABS: { id: ProductMovementFilter; label: string }[] = [
  { id: "received", label: "Received stock" },
  { id: "deducted", label: "Sold / Deducted" },
  { id: "all", label: "All changes" },
  { id: "other", label: "Transfers & adjustments" },
];

/**
 * Lazy-loaded received vs sold stock totals, per-godown movement summary,
 * and slip-linked transaction history for a single product.
 */
export const ProductActivityPanel = memo(function ProductActivityPanel({
  product,
  initialGodownId = "",
  compact = false,
}: ProductActivityPanelProps) {
  const [filter, setFilter] = useState<ProductMovementFilter>("all");
  const [godownId, setGodownId] = useState(initialGodownId);
  const [historyOpen, setHistoryOpen] = useState(!compact);

  const summary = useProductStockActivity(product.id, true);
  const movements = useProductStockMovements(product.id, filter, godownId, historyOpen);

  const s = summary.data;
  const rows = movements.data?.pages.flatMap((p) => p.items) ?? [];

  const body = (
    <div className="flex flex-col gap-4">
      {summary.isPending ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : summary.isError ? (
        <p role="alert" className="text-sm text-danger">
          {summary.error.message}
        </p>
      ) : s ? (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-control border border-success/30 bg-success-soft/25 p-3">
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                <span>Total received stock</span>
                <PackagePlus className="size-4 text-success" aria-hidden />
              </span>
              <p className="mt-1 text-lg font-semibold text-success tabular-nums">
                +{showQty(s.totalReceived, product)}
              </p>
              {product.unit === "piece" && product.piecesPerBox ? (
                <p className="text-xs text-muted tabular-nums">{formatQty(s.totalReceived, "piece")}</p>
              ) : null}
              <p className="mt-1 text-xs text-muted tabular-nums">
                {s.receiptCount} {s.receiptCount === 1 ? "entry" : "entries"}
                {s.lastReceivedAt ? ` · Last: ${fmtDateTime(s.lastReceivedAt)}` : ""}
              </p>
            </div>

            <div className="rounded-control border border-danger/30 bg-danger-soft/20 p-3">
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                <span>Total sold / deducted</span>
                <PackageMinus className="size-4 text-danger" aria-hidden />
              </span>
              <p className="mt-1 text-lg font-semibold text-danger tabular-nums">
                −{showQty(s.totalSold, product)}
              </p>
              {product.unit === "piece" && product.piecesPerBox ? (
                <p className="text-xs text-muted tabular-nums">{formatQty(s.totalSold, "piece")}</p>
              ) : null}
              <p className="mt-1 text-xs text-muted tabular-nums">
                {s.deductionCount} {s.deductionCount === 1 ? "slip" : "slips"}
                {s.totalReversed > 0 ? ` (${showQty(s.totalReversed, product)} undone)` : ""}
                {s.lastDeductedAt ? ` · Last: ${fmtDateTime(s.lastDeductedAt)}` : ""}
              </p>
            </div>

            <div className="rounded-control border border-border bg-surface p-3">
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
                <span>Current available stock</span>
                <Boxes className="size-4 text-primary" aria-hidden />
              </span>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
                {showQty(s.currentAvailable, product)}
              </p>
              {product.unit === "piece" && product.piecesPerBox ? (
                <p className="text-xs text-muted tabular-nums">{formatQty(s.currentAvailable, "piece")}</p>
              ) : null}
              <p className="mt-1 text-xs text-muted tabular-nums">
                In godowns
                {s.currentDisplay > 0 ? ` · ${showQty(s.currentDisplay, product)} display` : ""}
                {s.currentDamaged > 0 ? ` · ${showQty(s.currentDamaged, product)} damaged` : ""}
              </p>
            </div>
          </div>

          {s.byGodown.length > 0 && (
            <div className="overflow-x-auto rounded-control border border-border bg-surface">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="border-b border-border bg-surface-muted/40 text-xs text-muted uppercase">
                  <tr>
                    <th className="px-3 py-2 font-medium">Godown</th>
                    <th className="px-3 py-2 text-right font-medium">Received</th>
                    <th className="px-3 py-2 text-right font-medium">Sold / Deducted</th>
                    <th className="px-3 py-2 text-right font-medium">Available</th>
                    {!compact && <th className="px-3 py-2 font-medium">Last received / deducted</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {s.byGodown.map((g) => (
                    <tr key={g.godownId} className="hover:bg-surface-muted/30">
                      <td className="px-3 py-2 font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          <Warehouse className="size-3.5 text-muted" aria-hidden />
                          {g.godownName}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-medium text-success tabular-nums">
                        {g.receivedQty > 0 ? `+${showQty(g.receivedQty, product)}` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-medium text-danger tabular-nums">
                        {g.soldQty > 0 ? `−${showQty(g.soldQty, product)}` : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {showQty(Math.max(0, g.currentQty - g.displayQty), product)}
                        {g.damagedQty > 0 && (
                          <span className="block text-xs font-normal text-danger">
                            +{showQty(g.damagedQty, product)} damaged
                          </span>
                        )}
                      </td>
                      {!compact && (
                        <td className="px-3 py-2 text-xs text-muted tabular-nums">
                          {g.lastReceivedAt ? <div>In: {fmtDateTime(g.lastReceivedAt)}</div> : null}
                          {g.lastDeductedAt ? <div>Out: {fmtDateTime(g.lastDeductedAt)}</div> : null}
                          {!g.lastReceivedAt && !g.lastDeductedAt ? "—" : null}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}

      {compact && !historyOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="outline" size="sm" onClick={() => setHistoryOpen(true)}>
            <History className="size-4" aria-hidden /> Load received &amp; deducted history
          </Button>
          <Link href={`/admin/products/${product.id}`} className="text-xs font-medium text-primary hover:underline">
            Full product page →
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter product stock history">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === t.id}
                  onClick={() => setFilter(t.id)}
                  className={cn(
                    "h-8 rounded-control border px-2.5 text-xs font-medium transition-colors",
                    filter === t.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {s && s.byGodown.length > 1 && (
              <Select
                aria-label="Filter history by godown"
                className="h-8 w-auto text-xs"
                value={godownId}
                onChange={(e) => setGodownId(e.target.value)}
              >
                <option value="">All godowns</option>
                {s.byGodown.map((g) => (
                  <option key={g.godownId} value={g.godownId}>
                    {g.godownName}
                  </option>
                ))}
              </Select>
            )}
          </div>

          {movements.isPending ? (
            <Skeleton className="h-28" />
          ) : movements.isError ? (
            <p className="text-sm text-danger">{movements.error.message}</p>
          ) : rows.length === 0 ? (
            <p className="rounded-control border border-dashed border-border py-5 text-center text-sm text-muted">
              No stock transactions found for this filter.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-border rounded-control border border-border bg-surface">
                {rows.map((m) => {
                  const isIn = m.qtyChange > 0;
                  return (
                    <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn("inline-flex items-center gap-1 font-medium", isIn ? "text-success" : "text-danger")}>
                            {isIn ? <ArrowDownLeft className="size-3.5" aria-hidden /> : <ArrowUpRight className="size-3.5" aria-hidden />}
                            {MOVEMENT_LABEL[m.kind]}
                          </span>
                          <Badge tone="neutral">{m.godownName}</Badge>
                          {m.slipId && m.slipNo && (
                            <Link
                              href={`/admin/slips/${m.slipId}`}
                              className="inline-flex items-center gap-1 rounded-control bg-info-soft/70 px-2 py-0.5 text-xs font-semibold text-primary hover:underline"
                            >
                              <ClipboardList className="size-3" aria-hidden />
                              {m.slipNo}
                            </Link>
                          )}
                          {m.slipStatus && <SlipStatusBadge status={m.slipStatus} />}
                        </div>
                        <p className="mt-0.5 text-xs text-muted tabular-nums">
                          {fmtDateTime(m.createdAt, true)}
                          {m.createdByName ? ` · ${m.createdByName}` : ""}
                          {m.customerName ? ` · Customer: ${m.customerName}` : ""}
                          {m.vehicleNo ? ` · Vehicle: ${m.vehicleNo}` : ""}
                          {m.note && m.note !== m.slipNo ? ` · ${m.note}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <span className={cn("block font-semibold", isIn ? "text-success" : "text-danger")}>
                          {isIn ? "+" : "−"}
                          {showQty(Math.abs(m.qtyChange), product)}
                        </span>
                        <span className="block text-xs text-muted">
                          After: {showQty(m.qtyAfter, product)}
                          {product.unit === "piece" && product.piecesPerBox
                            ? ` (${formatNumber(m.qtyAfter)} pcs)`
                            : ""}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {movements.hasNextPage && (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  loading={movements.isFetchingNextPage}
                  onClick={() => void movements.fetchNextPage()}
                >
                  Show more history
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  if (compact) return body;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Received &amp; sold stock breakdown (all history)</CardTitle>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
});
