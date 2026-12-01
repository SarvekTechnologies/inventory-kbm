"use client";

import { ClipboardList, Plus, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { useMasterList } from "@/frontend/queries/master-data";
import { useAdminSlips, useMySlips, usePendingSlipCount } from "@/frontend/queries/slips";
import { useStaffList } from "@/frontend/queries/staff";
import type { MasterRecord } from "@/shared/master-data";
import { EMPTY_SLIP_FILTERS, SLIP_STATUS_LABEL, SLIP_STATUSES, type Slip, type SlipFilters, type SlipStatus } from "@/shared/slips";
import { fmtDateTime, SlipStatusBadge } from "./slip-status-badge";

function SlipRow({ slip, href, showStaff }: { slip: Slip; href: string; showStaff: boolean }) {
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold">{slip.slipNumber}</span>
            <SlipStatusBadge slip={slip} />
          </div>
          <p className="truncate text-xs text-muted">
            {showStaff && `${slip.staffName} · `}
            {slip.lines.length} item{slip.lines.length === 1 ? "" : "s"}
            {slip.customerName && ` · ${slip.customerName}`}
            {slip.vehicleNumber && ` · ${slip.vehicleNumber}`}
          </p>
        </div>
        <span className="shrink-0 text-right text-xs text-muted">{fmtDateTime(slip.submittedAt ?? slip.createdAt)}</span>
      </Link>
    </li>
  );
}

function ListBody({
  q,
  hrefFor,
  showStaff,
  empty,
}: {
  q: ReturnType<typeof useMySlips>;
  hrefFor: (s: Slip) => string;
  showStaff: boolean;
  empty: string;
}) {
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError)
    return (
      <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
        Could not load slips.
        <Button size="sm" variant="outline" onClick={() => q.refetch()}>
          <RefreshCw className="size-4" aria-hidden /> Retry
        </Button>
      </Card>
    );
  if (items.length === 0) return <Card className="p-8 text-center text-sm text-muted">{empty}</Card>;
  return (
    <>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-border">
          {items.map((s) => (
            <SlipRow key={s.id} slip={s} href={hrefFor(s)} showStaff={showStaff} />
          ))}
        </ul>
      </Card>
      {q.hasNextPage ? (
        <Button variant="outline" className="self-center" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
          Load more
        </Button>
      ) : (
        <p className="text-center text-xs text-muted">End of list</p>
      )}
    </>
  );
}

function Heading({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
          <ClipboardList className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted">{subtitle}</p>
        </div>
      </div>
      {action}
    </div>
  );
}

/** Staff: own slips with status tabs. */
export function MySlips({ uid }: { uid: string }) {
  const [status, setStatus] = useState<SlipStatus | "">("");
  const q = useMySlips(uid, status);
  return (
    <div className="flex flex-col gap-4">
      <Heading
        title="My loading slips"
        subtitle="Stock is deducted only when an administrator finalizes a slip."
        action={
          <Link
            href="/staff/slips/new"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-control bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-4" aria-hidden /> New slip
          </Link>
        }
      />
      <div role="tablist" aria-label="Status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {(["", ...SLIP_STATUSES] as const).map((s) => (
          <button
            key={s || "all"}
            role="tab"
            aria-selected={status === s}
            onClick={() => setStatus(s)}
            className={cn(
              "shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
              status === s ? "bg-primary text-primary-foreground" : "bg-surface-muted text-muted hover:text-foreground",
            )}
          >
            {s ? SLIP_STATUS_LABEL[s] : "All"}
          </button>
        ))}
      </div>
      <ListBody q={q} hrefFor={(s) => `/staff/slips/${s.id}`} showStaff={false} empty="No slips here yet." />
    </div>
  );
}

/** Admin: every slip, filterable. Defaults to submitted (awaiting review). */
export function AdminSlips() {
  const [filters, setFilters] = useState<SlipFilters>({ ...EMPTY_SLIP_FILTERS, status: "submitted" });
  const [number, setNumber] = useState("");
  const q = useAdminSlips(filters);
  const pending = usePendingSlipCount(true);
  const staff = useStaffList();
  const godowns = useMasterList("godowns");

  return (
    <div className="flex flex-col gap-4">
      <Heading
        title="Loading slips"
        subtitle={pending === null ? "Review and finalize submitted slips." : `${pending}${pending >= 100 ? "+" : ""} awaiting review.`}
      />
      <Card className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
        <form
          className="relative sm:col-span-2 lg:col-span-1"
          onSubmit={(e) => {
            e.preventDefault();
            setFilters({ ...EMPTY_SLIP_FILTERS, slipNumber: number });
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            value={number}
            onChange={(e) => {
              setNumber(e.target.value);
              if (!e.target.value) setFilters({ ...filters, slipNumber: "" });
            }}
            placeholder="Slip no. (Enter)"
            aria-label="Find slip by number"
            className="pl-9 font-mono"
          />
        </form>
        <Select aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, slipNumber: "", status: e.target.value as SlipStatus | "" })}>
          <option value="">All statuses</option>
          {SLIP_STATUSES.map((s) => (
            <option key={s} value={s}>
              {SLIP_STATUS_LABEL[s]}
            </option>
          ))}
        </Select>
        <Input
          type="date"
          aria-label="Date"
          value={filters.dateKey}
          onChange={(e) => setFilters({ ...filters, slipNumber: "", dateKey: e.target.value })}
        />
        <Select aria-label="Staff" value={filters.staffId} onChange={(e) => setFilters({ ...filters, slipNumber: "", staffId: e.target.value })}>
          <option value="">All staff</option>
          {(staff.data ?? []).map((s) => (
            <option key={s.uid} value={s.uid}>
              {s.displayName}
            </option>
          ))}
        </Select>
        <Select aria-label="Godown" value={filters.godownId} onChange={(e) => setFilters({ ...filters, slipNumber: "", godownId: e.target.value })}>
          <option value="">All godowns</option>
          {(godowns.data ?? []).map((g) => (
            <option key={g.id} value={g.id}>
              {(g as MasterRecord<"godowns">).name}
            </option>
          ))}
        </Select>
      </Card>
      <ListBody q={q} hrefFor={(s) => `/admin/slips/${s.id}`} showStaff empty="No slips match these filters." />
    </div>
  );
}
