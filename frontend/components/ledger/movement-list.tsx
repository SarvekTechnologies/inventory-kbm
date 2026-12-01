"use client";

import Link from "next/link";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import type { MovementRow } from "@/frontend/queries/ledger";
import { formatQuantity } from "@/shared/conversion";
import { MOVEMENT_LABEL, type MovementType } from "@/shared/stock";
import { UNIT_LABEL } from "@/shared/units";

const TONE: Record<MovementType, "success" | "danger" | "info" | "warning" | "neutral"> = {
  OPENING: "success",
  PURCHASE: "success",
  SLIP_DEDUCTION: "danger",
  ADJUSTMENT: "warning",
  TRANSFER_OUT: "info",
  TRANSFER_IN: "info",
  REVERSAL: "warning",
  CORRECTION: "warning",
};

function refLink(m: MovementRow) {
  if (m.refType === "loadingSlip") return `/admin/slips/${m.refId}`;
  return null;
}

interface InfiniteLike {
  data?: { pages: Array<{ items: MovementRow[] }> };
  isPending: boolean;
  isError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
  refetch: () => unknown;
}

/** Ledger rows: when, what, where, how much (signed), balance before → after, who, reference. */
export function MovementList({ q, showProduct = true, empty = "No movements." }: { q: InfiniteLike; showProduct?: boolean; empty?: string }) {
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isPending) return <Skeleton className="h-48" />;
  if (q.isError)
    return (
      <Card className="flex items-center justify-center gap-3 p-6 text-sm">
        Could not load movements.
        <Button size="sm" variant="outline" onClick={() => q.refetch()}>
          Retry
        </Button>
      </Card>
    );
  if (items.length === 0) return <p className="py-4 text-sm text-muted">{empty}</p>;

  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-border">
        {items.map((m) => {
          const unit = m.unitsSnapshot?.primary ?? "box";
          const href = refLink(m);
          return (
            <li key={m.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[m.type]}>{MOVEMENT_LABEL[m.type]}</Badge>
                  {showProduct && (
                    <span className="truncate text-sm font-medium">
                      {m.productName} <span className="font-mono text-xs text-muted">{m.tileCode}</span>
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-muted">
                  {m.godownName} · {m.batchCode ? `Batch ${m.batchCode}` : "No batch"} · {m.performedByName} ·{" "}
                  {m.createdAt ? new Date(m.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : m.dateKey}
                  {href && (
                    <>
                      {" · "}
                      <Link href={href} className="text-primary underline">
                        view slip
                      </Link>
                    </>
                  )}
                </p>
                {m.remarks && <p className="truncate text-xs text-muted">{m.remarks}</p>}
              </div>
              <div className="tabular shrink-0 text-left sm:text-right">
                <p className={cn("text-sm font-semibold", m.qtyMilli < 0 ? "text-danger" : "text-success")}>
                  {m.qtyMilli > 0 ? "+" : "−"}
                  {formatQuantity(Math.abs(m.qtyMilli), unit)}
                  {m.entered && m.entered.unit !== unit && (
                    <span className="ml-1 text-xs font-normal text-muted">
                      ({m.entered.qty} {UNIT_LABEL[m.entered.unit].many})
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted">
                  {formatQuantity(m.balanceBeforeMilli, unit)} → {formatQuantity(m.balanceAfterMilli, unit)}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      {q.hasNextPage && (
        <Button variant="outline" size="sm" className="self-center" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
          Load more
        </Button>
      )}
    </div>
  );
}
