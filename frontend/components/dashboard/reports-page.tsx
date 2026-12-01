"use client";

import { BarChart3 } from "lucide-react";
import { useMemo, useState } from "react";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { ChartCard } from "@/frontend/components/charts/chart-card";
import { ExportButton } from "@/frontend/components/excel/export-button";
import { dayLabel } from "@/frontend/components/charts/chart-utils";
import { TimeChart } from "@/frontend/components/charts/time-chart";
import { lastNDays, useDailyStats, type UnitTotals } from "@/frontend/queries/dashboard";
import { formatQuantity } from "@/shared/conversion";
import { businessDateKey } from "@/shared/stock";
import { UNIT_LABEL, UNITS, type Unit } from "@/shared/units";

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length < 366) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const sum = (rows: UnitTotals[], u: Unit) => rows.reduce((s, r) => s + (r[u] ?? 0), 0);

/** Daily operations report over a chosen range (max one year), from the daily read model. */
export function ReportsPage() {
  const initial = useMemo(() => lastNDays(30), []);
  const [from, setFrom] = useState(initial[0]!);
  const [to, setTo] = useState(businessDateKey());
  const valid = from <= to;
  const days = useMemo(() => (valid ? daysBetween(from, to) : []), [from, to, valid]);
  const daily = useDailyStats(from, to);
  const rows = days.map((k) => daily.data?.get(k) ?? { dateKey: k, in: {}, out: {}, byType: {}, finalizedSlips: 0, reversedSlips: 0 });

  const dispatched = rows.map((r) => r.byType.SLIP_DEDUCTION ?? {});
  const units = UNITS.filter((u) => sum(dispatched, u) || sum(rows.map((r) => r.in), u) || sum(rows.map((r) => r.out), u));
  const totalSlips = rows.reduce((s, r) => s + r.finalizedSlips, 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
          <BarChart3 className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
          <p className="text-sm text-muted">Daily finalized loading and stock in/out. Detailed lists are available as Excel exports.</p>
        </div>
      </div>

      <Card className="flex flex-wrap items-end gap-3 p-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          From
          <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          To
          <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </label>
        {!valid && <p className="text-sm text-danger">“From” must be on or before “To”.</p>}
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <p className="text-sm font-medium">Excel exports</p>
        <div className="flex flex-wrap gap-2">
          <ExportButton kind="inventory">Complete inventory</ExportButton>
          <ExportButton kind="catalogue">Product catalogue</ExportButton>
          <ExportButton kind="godown-stock">Godown-wise stock</ExportButton>
          <ExportButton kind="batch-stock">Batch-wise stock</ExportButton>
          <ExportButton kind="slips" params={{ from, to }} disabled={!valid}>Loading slips (date range)</ExportButton>
          <ExportButton kind="movements" params={{ from, to }} disabled={!valid}>Stock movements (date range)</ExportButton>
        </div>
        <p className="text-xs text-muted">Date-range exports use the dates above. Each file includes an Info sheet with the time, your name and the filters.</p>
      </Card>

      {daily.isPending ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-sm text-muted">Slips finalized</p>
              <p className="text-3xl font-semibold">{totalSlips.toLocaleString()}</p>
            </Card>
            {units.map((u) => (
              <Card key={u} className="p-4">
                <p className="text-sm text-muted">Dispatched ({UNIT_LABEL[u].many})</p>
                <p className="text-3xl font-semibold">{formatQuantity(sum(dispatched, u), u).replace(/ \S+( \S+)?$/, "")}</p>
              </Card>
            ))}
          </div>

          {units.map((u) => {
            const word = UNIT_LABEL[u].many;
            const values = dispatched.map((d) => (d[u] ?? 0) / 1000);
            return (
              <ChartCard
                key={u}
                title={`Dispatched per day — ${word}`}
                chart={<TimeChart days={days} kind="columns" series={[{ key: u, label: "Dispatched", color: "var(--series-1)", values }]} format={(v) => `${v.toLocaleString()} ${word}`} ariaLabel={`Dispatched per day in ${word}`} />}
                table={{
                  head: ["Day", `Dispatched`, "In", "Out", "Slips"],
                  rows: rows.map((r, i) => [
                    dayLabel(days[i]!),
                    formatQuantity(r.byType.SLIP_DEDUCTION?.[u] ?? 0, u),
                    formatQuantity(r.in[u] ?? 0, u),
                    formatQuantity(r.out[u] ?? 0, u),
                    r.finalizedSlips,
                  ]),
                }}
              />
            );
          })}
          {units.length === 0 && <Card className="p-8 text-center text-sm text-muted">No activity in this period.</Card>}
        </>
      )}
    </div>
  );
}
