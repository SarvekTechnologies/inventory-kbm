"use client";

import { showQty } from "@/frontend/components/products/stock-actions";
import { AlertTriangle, CheckCircle2, ClipboardList, Package, PackagePlus, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { usePendingDamageCount } from "@/frontend/queries/damage";
import { useCompanySummary, useDashboardCounts } from "@/frontend/queries/dashboard";
import { useProducts } from "@/frontend/queries/inventory";
import { useOldSlipCleanup, useSlipList } from "@/frontend/queries/slips";
import { EMPTY_PRODUCT_FILTERS, formatNumber } from "@/shared/catalog";

/** Admin home: what needs attention today, in plain numbers. */
export function AdminDashboard() {
  const counts = useDashboardCounts();
  const c = counts.data;
  // Daily housekeeping: slips older than 5 days lose their photo; old closed ones go.
  useOldSlipCleanup(true);
  const damageWaiting = usePendingDamageCount().data ?? 0;
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="text-muted">What needs your attention today.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <QuickLink href="/admin/inventory/add" icon={<PackagePlus className="size-5" aria-hidden />}>
            Add products & stock
          </QuickLink>
          <QuickLink href="/admin/slips/new" icon={<Plus className="size-5" aria-hidden />}>
            Create slip
          </QuickLink>
        </div>
      </header>

      {counts.isError && (
        <p role="alert" className="rounded-control bg-danger-soft px-4 py-3 text-danger">
          {counts.error.message}
        </p>
      )}
      {damageWaiting > 0 && (
        <Link href="/admin/damage" className="flex items-center gap-3 rounded-card border border-danger/40 bg-danger-soft px-4 py-3 font-medium text-danger hover:border-danger">
          <AlertTriangle className="size-5 shrink-0" aria-hidden />
          {damageWaiting} damage report{damageWaiting === 1 ? "" : "s"} waiting for you — review
        </Link>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Slips waiting for you" value={c?.waitingSlips} href="/admin/slips" tone={c?.waitingSlips ? "info" : undefined} icon={<ClipboardList className="size-5" aria-hidden />} />
        <Stat label="Tiles low on stock" value={c?.lowStock} href="/admin/inventory?low=1" tone={c?.lowStock ? "warning" : undefined} icon={<AlertTriangle className="size-5" aria-hidden />} />
        <Stat label="Slips finalized today" value={c?.finalizedToday} icon={<CheckCircle2 className="size-5" aria-hidden />} />
        <Stat label="Tiles in use" value={c?.products} href="/admin/inventory" icon={<Package className="size-5" aria-hidden />} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <WaitingSlips />
        <LowStock />
      </div>
      <CompanyTable />
    </div>
  );
}

function QuickLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex h-12 items-center gap-2 rounded-control bg-primary px-5 font-medium text-primary-foreground hover:bg-primary-hover">
      {icon}
      {children}
    </Link>
  );
}

function Stat({ label, value, href, icon, tone }: { label: string; value: number | undefined; href?: string; icon: ReactNode; tone?: "info" | "warning" }) {
  const body = (
    <Card className={cn("flex h-full flex-col gap-2 p-4", href && "hover:border-primary", tone === "warning" && "border-warning/50 bg-warning-soft/40", tone === "info" && "border-primary/40 bg-info-soft/40")}>
      <span className="flex items-center gap-2 text-sm text-muted">
        {icon}
        {label}
      </span>
      {value === undefined ? <Skeleton className="h-9 w-16" /> : <span className="text-3xl font-semibold tabular-nums">{formatNumber(value)}</span>}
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

function WaitingSlips() {
  const slips = useSlipList("all", "submitted");
  const items = slips.data?.pages[0]?.items.slice(0, 5) ?? [];
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Slips waiting</CardTitle>
        <Link href="/admin/slips" className="text-sm font-medium text-primary underline">
          See all
        </Link>
      </CardHeader>
      <CardContent>
        {slips.isPending ? (
          <Skeleton className="h-24" />
        ) : slips.isError ? (
          <p className="text-danger">{slips.error.message}</p>
        ) : items.length === 0 ? (
          <p className="text-muted">Nothing waiting. 🎉</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((s) => (
              <li key={s.id}>
                <Link href={`/admin/slips/${s.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary">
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
        )}
      </CardContent>
    </Card>
  );
}

function LowStock() {
  const low = useProducts({ ...EMPTY_PRODUCT_FILTERS, lowOnly: true });
  const rows = low.data?.pages[0]?.rows ?? [];
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Low stock</CardTitle>
        <Link href="/admin/inventory?low=1" className="text-sm font-medium text-primary underline">
          See all
        </Link>
      </CardHeader>
      <CardContent>
        {low.isPending ? (
          <Skeleton className="h-24" />
        ) : low.isError ? (
          <p className="text-danger">{low.error.message}</p>
        ) : rows.length === 0 ? (
          <p className="text-muted">No tile is below its alert level.</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((p) => (
              <li key={p.id}>
                <Link href={`/admin/products/${p.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:text-primary">
                  <span>
                    <span className="font-semibold">{p.tileCode}</span>
                    <span className="block text-sm text-muted">
                      {p.companyName} · {p.sizeLabel}
                    </span>
                  </span>
                  <span className="text-right text-sm tabular-nums">
                    <span className="font-semibold text-warning">{showQty(p.totalQty, p)}</span>
                    <span className="block text-muted">alert at {formatNumber(p.lowStockThreshold)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** "1,200 pcs", "40 boxes", "12 bags" — one line per unit that has stock; "0" when none. */
function UnitTotals({ pieces, boxes, bags }: { pieces: number; boxes: number; bags: number }) {
  const parts = [
    pieces ? `${formatNumber(pieces)} pcs` : null,
    boxes ? `${formatNumber(boxes)} ${boxes === 1 ? "box" : "boxes"}` : null,
    bags ? `${formatNumber(bags)} ${bags === 1 ? "bag" : "bags"}` : null,
  ].filter(Boolean);
  if (!parts.length) return <>0</>;
  return (
    <>
      {parts.map((p) => (
        <span key={p} className="block whitespace-nowrap">
          {p}
        </span>
      ))}
    </>
  );
}

export function CompanyTable() {
  const summary = useCompanySummary();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Stock by company</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {summary.isPending ? (
          <Skeleton className="h-32" />
        ) : summary.isError ? (
          <p className="text-danger">{summary.error.message}</p>
        ) : summary.data.length === 0 ? (
          <p className="text-muted">No companies yet.</p>
        ) : (
          <table className="w-full text-left">
            <thead className="text-sm text-muted">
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
              {summary.data.map((r) => (
                <tr key={r.companyId}>
                  <td className="py-2.5 pr-3">
                    <Link href={`/admin/inventory?company=${r.companyId}`} className="font-medium hover:text-primary hover:underline">
                      {r.companyName}
                    </Link>
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(r.products)}</td>
                  <td className={cn("py-2.5 pr-3 text-right tabular-nums", r.lowStock > 0 && "font-semibold text-warning")}>{formatNumber(r.lowStock)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    <UnitTotals pieces={r.totalPieces} boxes={r.totalBoxes} bags={r.totalBags} />
                  </td>
                  <td className={cn("py-2.5 pr-3 text-right tabular-nums", r.damagedPieces + r.damagedBoxes + r.damagedBags > 0 && "font-semibold text-danger")}>
                    <UnitTotals pieces={r.damagedPieces} boxes={r.damagedBoxes} bags={r.damagedBags} />
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    <UnitTotals pieces={r.displayPieces} boxes={r.displayBoxes} bags={r.displayBags} />
                  </td>
                  <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                    <UnitTotals
                      pieces={r.totalPieces + r.damagedPieces + r.displayPieces}
                      boxes={r.totalBoxes + r.damagedBoxes + r.displayBoxes}
                      bags={r.totalBags + r.damagedBags + r.displayBags}
                    />
                  </td>
                  <td className="py-2.5 text-right text-muted tabular-nums">{r.physicalSqft ? formatNumber(r.physicalSqft) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
