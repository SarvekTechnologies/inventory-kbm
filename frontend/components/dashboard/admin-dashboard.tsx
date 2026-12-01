"use client";

import {
  AlertTriangle,
  ArrowRight,
  ClipboardList,
  Package,
  TriangleAlert,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { BarList } from "@/frontend/components/charts/bar-list";
import { ChartCard, ChartEmpty } from "@/frontend/components/charts/chart-card";
import { dayLabel } from "@/frontend/components/charts/chart-utils";
import { TimeChart } from "@/frontend/components/charts/time-chart";
import { SlipStatusBadge } from "@/frontend/components/slips/slip-status-badge";
import {
  lastNDays,
  useDailyStats,
  useDashboardCounts,
  useLowStockProducts,
  useRecentMovements,
  useRecentSlips,
  useStockStats,
  type UnitTotals,
} from "@/frontend/queries/dashboard";
import { useMasterList } from "@/frontend/queries/master-data";
import { usePendingSlipCount } from "@/frontend/queries/slips";
import { formatQuantity } from "@/shared/conversion";
import type { MasterRecord } from "@/shared/master-data";
import { MOVEMENT_LABEL, type MovementType } from "@/shared/stock";
import { UNIT_LABEL, UNITS, type Unit } from "@/shared/units";

const DAYS = 14;

function StatTile({
  label,
  value,
  href,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number | undefined;
  href?: string;
  icon: typeof Package;
  tone?: "warning";
}) {
  const body = (
    <Card className="flex h-full flex-col gap-2 p-4 transition-colors hover:bg-surface-muted">
      <span className="flex items-center gap-2 text-sm text-muted">
        <Icon
          className={
            tone === "warning" && value ? "size-4 text-warning" : "size-4"
          }
          aria-hidden
        />{" "}
        {label}
      </span>
      {value === undefined ? (
        <Skeleton className="h-8 w-16" />
      ) : (
        <span className="text-3xl font-semibold">{value.toLocaleString()}</span>
      )}
    </Card>
  );
  return href ? (
    <Link
      href={href}
      className="rounded-card focus-visible:outline-2 focus-visible:outline-ring"
    >
      {body}
    </Link>
  ) : (
    body
  );
}

/** Units that actually hold stock (products of different units are never summed together). */
function unitsIn(totals: UnitTotals): Unit[] {
  return UNITS.filter((u) => (totals[u] ?? 0) !== 0);
}

export function AdminDashboard() {
  const counts = useDashboardCounts();
  const pending = usePendingSlipCount(true);
  const stock = useStockStats();
  const days = useMemo(() => lastNDays(DAYS), []);
  const daily = useDailyStats(days[0]!, days[days.length - 1]!);
  const low = useLowStockProducts();
  const slips = useRecentSlips();
  const moves = useRecentMovements();
  const godowns = useMasterList("godowns");
  const categories = useMasterList("categories");

  const available = unitsIn(stock.data?.total ?? {});
  const [unitChoice, setUnitChoice] = useState<Unit | null>(null);
  const unit: Unit =
    unitChoice && available.includes(unitChoice)
      ? unitChoice
      : (available[0] ?? "box");
  const fmt = (milli: number) => formatQuantity(milli, unit);

  const nameOf = (rows: MasterRecord[] | undefined) =>
    new Map((rows ?? []).map((r) => [r.id, (r as { name: string }).name]));
  const godownNames = nameOf(godowns.data);
  const categoryNames = nameOf(categories.data);

  const distribution = (
    by: Record<string, UnitTotals> | undefined,
    names: Map<string, string>,
  ) =>
    Object.entries(by ?? {})
      .map(([id, t]) => ({
        key: id,
        label: names.get(id) ?? "—",
        value: (t[unit] ?? 0) / 1000,
        display: fmt(t[unit] ?? 0),
      }))
      .filter((d) => d.value > 0)
      .sort((a, b) => b.value - a.value);
  const byGodown = distribution(stock.data?.byGodown, godownNames);
  const byCategory = distribution(stock.data?.byCategory, categoryNames);

  const series = (
    pick: (d: {
      in: UnitTotals;
      out: UnitTotals;
      byType: Record<string, UnitTotals>;
      finalizedSlips: number;
    }) => number,
  ) =>
    days.map((k) => {
      const d = daily.data?.get(k);
      return d ? pick(d) : 0;
    });
  const finalizedQty = series(
    (d) => (d.byType.SLIP_DEDUCTION?.[unit] ?? 0) / 1000,
  );
  const stockIn = series((d) => (d.in[unit] ?? 0) / 1000);
  const stockOut = series((d) => (d.out[unit] ?? 0) / 1000);
  const unitWord = UNIT_LABEL[unit].many;
  const unitPicker =
    available.length > 1 ? (
      <Select
        aria-label="Unit"
        value={unit}
        onChange={(e) => setUnitChoice(e.target.value as Unit)}
        className="h-8 w-28 text-xs"
      >
        {available.map((u) => (
          <option key={u} value={u}>
            {UNIT_LABEL[u].many}
          </option>
        ))}
      </Select>
    ) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted">
          Live figures from Firestore. Stock of products kept in different units
          is shown per unit.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Link
          href="/admin/slips"
          className="rounded-card focus-visible:outline-2 focus-visible:outline-ring sm:col-span-2 lg:col-span-1 lg:row-span-1"
        >
          <Card className="flex h-full flex-col gap-1 bg-info-soft p-4">
            <span className="flex items-center gap-2 text-sm text-primary">
              <ClipboardList className="size-4" aria-hidden /> Slips awaiting
              review
            </span>
            {pending === null ? (
              <Skeleton className="h-12 w-16" />
            ) : (
              <span className="text-5xl font-semibold">{pending}</span>
            )}
            <span className="mt-auto flex items-center gap-1 text-xs text-primary">
              Review now <ArrowRight className="size-3" aria-hidden />
            </span>
          </Card>
        </Link>
        <StatTile
          label="Finalized today"
          value={counts.data?.finalizedToday}
          icon={ClipboardList}
          href="/admin/slips"
        />
        <StatTile
          label="Active products"
          value={counts.data?.activeProducts}
          icon={Package}
          href="/admin/products"
        />
        <StatTile
          label="Low-stock products"
          value={counts.data?.lowStock}
          icon={TriangleAlert}
          tone="warning"
          href="/admin/inventory"
        />
        <StatTile
          label="Active staff"
          value={counts.data?.activeStaff}
          icon={Users}
          href="/admin/staff"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Total stock</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-6">
          {stock.isPending ? (
            <Skeleton className="h-10 w-60" />
          ) : available.length === 0 ? (
            <p className="text-sm text-muted">No stock recorded yet.</p>
          ) : (
            available.map((u) => (
              <div key={u}>
                <p className="text-xs text-muted">
                  Products kept in {UNIT_LABEL[u].many}
                </p>
                <p className="text-2xl font-semibold">
                  {formatQuantity(stock.data!.total[u] ?? 0, u)}
                </p>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <ChartCard
          title="Stock by godown"
          description={`In ${unitWord}`}
          actions={unitPicker}
          chart={
            byGodown.length ? (
              <BarList
                data={byGodown}
                ariaLabel={`Stock by godown in ${unitWord}`}
              />
            ) : (
              <ChartEmpty>No stock in {unitWord}.</ChartEmpty>
            )
          }
          table={{
            head: ["Godown", unitWord],
            rows: byGodown.map((d) => [d.label, d.display]),
          }}
        />
        <ChartCard
          title="Stock by category"
          description={`In ${unitWord}`}
          actions={unitPicker}
          chart={
            byCategory.length ? (
              <BarList
                data={byCategory}
                ariaLabel={`Stock by category in ${unitWord}`}
              />
            ) : (
              <ChartEmpty>No stock in {unitWord}.</ChartEmpty>
            )
          }
          table={{
            head: ["Category", unitWord],
            rows: byCategory.map((d) => [d.label, d.display]),
          }}
        />
        <ChartCard
          title="Finalized loading"
          description={`Quantity dispatched on finalized slips, last ${DAYS} days, in ${unitWord}`}
          chart={
            daily.isPending ? (
              <Skeleton className="h-48" />
            ) : finalizedQty.every((v) => v === 0) ? (
              <ChartEmpty>
                No slips finalized in the last {DAYS} days.
              </ChartEmpty>
            ) : (
              <TimeChart
                days={days}
                kind="columns"
                series={[
                  {
                    key: "q",
                    label: "Dispatched",
                    color: "var(--series-1)",
                    values: finalizedQty,
                  },
                ]}
                format={(v) => `${v.toLocaleString()} ${unitWord}`}
                ariaLabel={`Finalized loading per day in ${unitWord}`}
              />
            )
          }
          table={{
            head: ["Day", `Dispatched (${unitWord})`, "Slips finalized"],
            rows: days.map((k, i) => [
              dayLabel(k),
              finalizedQty[i]!.toLocaleString(),
              daily.data?.get(k)?.finalizedSlips ?? 0,
            ]),
          }}
        />
        <ChartCard
          title="Stock movement trend"
          description={`Stock in vs out per day (transfers excluded), in ${unitWord}`}
          chart={
            daily.isPending ? (
              <Skeleton className="h-48" />
            ) : stockIn.every((v) => v === 0) &&
              stockOut.every((v) => v === 0) ? (
              <ChartEmpty>
                No stock movement in the last {DAYS} days.
              </ChartEmpty>
            ) : (
              <TimeChart
                days={days}
                kind="lines"
                series={[
                  {
                    key: "in",
                    label: "In",
                    color: "var(--series-1)",
                    values: stockIn,
                  },
                  {
                    key: "out",
                    label: "Out",
                    color: "var(--series-2)",
                    values: stockOut,
                  },
                ]}
                format={(v) => `${v.toLocaleString()} ${unitWord}`}
                ariaLabel={`Stock in and out per day in ${unitWord}`}
              />
            )
          }
          table={{
            head: ["Day", `In (${unitWord})`, `Out (${unitWord})`],
            rows: days.map((k, i) => [
              dayLabel(k),
              stockIn[i]!.toLocaleString(),
              stockOut[i]!.toLocaleString(),
            ]),
          }}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-warning" aria-hidden /> Low
              stock
            </CardTitle>
          </CardHeader>
          <CardContent>
            {low.isPending ? (
              <Skeleton className="h-32" />
            ) : (low.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">Nothing below its threshold.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {low.data!.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/admin/products/${p.id}`}
                      className="flex items-center justify-between gap-2 py-2 hover:text-primary"
                    >
                      <span className="min-w-0 truncate">
                        {p.name}{" "}
                        <span className="font-mono text-xs text-muted">
                          {p.tileCode}
                        </span>
                      </span>
                      <span className="tabular shrink-0 text-xs text-muted">
                        {formatQuantity(p.totalStockMilli, p.units.primary)} /{" "}
                        {formatQuantity(p.minStockMilli, p.units.primary)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent loading slips</CardTitle>
          </CardHeader>
          <CardContent>
            {slips.isPending ? (
              <Skeleton className="h-32" />
            ) : (slips.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">No slips yet.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {slips.data!.map((s) => (
                  <li key={s.id}>
                    <Link
                      href={`/admin/slips/${s.id}`}
                      className="flex items-center justify-between gap-2 py-2 hover:text-primary"
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-mono text-xs">
                          {s.slipNumber}
                        </span>{" "}
                        · {s.staffName}
                      </span>
                      <SlipStatusBadge slip={s} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent stock activity</CardTitle>
            <Link
              href="/admin/ledger"
              className="text-xs text-primary hover:underline"
            >
              Ledger
            </Link>
          </CardHeader>
          <CardContent>
            {moves.isPending ? (
              <Skeleton className="h-32" />
            ) : (moves.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">No movements yet.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {moves.data!.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{m.productName}</span>
                      <span className="block truncate text-xs text-muted">
                        <Badge className="mr-1">
                          {MOVEMENT_LABEL[m.type as MovementType] ?? m.type}
                        </Badge>
                        {m.godownName} · {m.by}
                      </span>
                    </span>
                    <span
                      className={`tabular shrink-0 text-xs font-medium ${m.qtyMilli < 0 ? "text-danger" : "text-success"}`}
                    >
                      {m.qtyMilli > 0 ? "+" : "−"}
                      {formatQuantity(Math.abs(m.qtyMilli), m.unit)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
