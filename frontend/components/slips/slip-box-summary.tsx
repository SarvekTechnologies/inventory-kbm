"use client";

import { Boxes, Warehouse } from "lucide-react";
import { Badge } from "@/frontend/components/ui/badge";
import { Card } from "@/frontend/components/ui/card";
import { cn } from "@/frontend/lib/cn";
import { formatNumber } from "@/shared/catalog";
import type { SlipBoxSummary, SlipGodownSummary } from "@/shared/slips";

function formatGodownTotals(g: SlipGodownSummary): string {
  const boxPart =
    g.boxes > 0
      ? `${formatNumber(g.boxes)} ${g.boxes === 1 ? "Box" : "Boxes"}${g.loosePieces > 0 ? ` + ${formatNumber(g.loosePieces)} ${g.loosePieces === 1 ? "pc" : "pcs"}` : ""}`
      : g.loosePieces > 0
        ? `${formatNumber(g.loosePieces)} ${g.loosePieces === 1 ? "pc" : "pcs"}`
        : "";

  const parts = [
    boxPart || null,
    g.singlePieces > 0 ? `${formatNumber(g.singlePieces)} ${boxPart ? "single pcs" : g.singlePieces === 1 ? "pc" : "pcs"}` : null,
    g.bags > 0 ? `${formatNumber(g.bags)} ${g.bags === 1 ? "Bag" : "Bags"}` : null,
  ].filter((x): x is string => Boolean(x));

  return parts.join(" · ") || "0";
}

/**
 * Clean, compact, mobile-responsive Total Boxes & godown-wise breakdown card
 * used in both SlipEditor (sticky live updates) and SlipView.
 */
export function SlipBoxSummaryCard({
  summary,
  sticky = false,
  className,
}: {
  summary: SlipBoxSummary;
  sticky?: boolean;
  className?: string;
}) {
  return (
    <Card
      aria-label="Total boxes summary"
      className={cn(
        "flex flex-col gap-2.5 border-primary/30 bg-surface/95 p-3.5 backdrop-blur sm:p-4",
        sticky && "sticky bottom-3 z-20 shadow-md",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-control bg-info-soft text-primary">
            <Boxes className="size-4" aria-hidden />
          </span>
          <p className="text-base font-semibold text-foreground tabular-nums sm:text-lg">
            Total Boxes: <span className="text-primary">{formatNumber(summary.totalBoxes)}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
          {summary.totalLoosePieces > 0 && (
            <Badge tone="neutral">
              + {formatNumber(summary.totalLoosePieces)} loose {summary.totalLoosePieces === 1 ? "pc" : "pcs"}
            </Badge>
          )}
          {summary.totalBags > 0 && (
            <Badge tone="info">
              {formatNumber(summary.totalBags)} {summary.totalBags === 1 ? "Bag" : "Bags"}
            </Badge>
          )}
          {summary.totalSinglePieces > 0 && (
            <Badge tone="neutral">
              {formatNumber(summary.totalSinglePieces)} single {summary.totalSinglePieces === 1 ? "pc" : "pcs"}
            </Badge>
          )}
        </div>
      </div>

      {summary.byGodown.length === 0 ? (
        <p className="text-xs text-muted">Enter quantities above to see the godown-wise box breakdown.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3" aria-label="Godown-wise box breakdown">
          {summary.byGodown.map((g) => (
            <li
              key={g.godownId}
              className={cn(
                "flex items-center justify-between gap-2 rounded-control border px-3 py-1.5 text-sm",
                g.assigned ? "border-border bg-surface-muted/40" : "border-dashed border-border bg-surface-muted/20 text-muted",
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Warehouse className="size-3.5 shrink-0 text-muted" aria-hidden />
                <span className={cn("truncate font-medium", g.assigned ? "text-foreground" : "italic text-muted")}>
                  {g.godownName}
                </span>
              </span>
              <span className="shrink-0 font-semibold text-foreground tabular-nums">{formatGodownTotals(g)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
