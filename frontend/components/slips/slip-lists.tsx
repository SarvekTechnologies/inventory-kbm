"use client";

import { FileText, Paperclip, Plus, RefreshCw, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SlipStatusBadge, fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { useSlipList, type SlipSummary } from "@/frontend/queries/slips";
import { SLIP_STATUS_LABEL, STAFF_SLIP_DAYS, type SlipStatus } from "@/shared/slips";

const ADMIN_TABS: { value: SlipStatus | ""; label: string }[] = [
  { value: "submitted", label: SLIP_STATUS_LABEL.submitted },
  { value: "draft", label: "Drafts" },
  { value: "finalized", label: "Finalized" },
  { value: "", label: "All" },
];

/** Staff: their own slips from the last two days. */
export function MySlips() {
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My slips</h1>
          <p className="text-muted">Slips you made in the last {STAFF_SLIP_DAYS} days.</p>
        </div>
        <NewSlipButtons base="/staff" />
      </header>
      <SlipList scope="mine" status="" base="/staff" />
    </div>
  );
}

/** Admin: every slip, waiting ones first. */
export function AdminSlips() {
  const [status, setStatus] = useState<SlipStatus | "">("submitted");
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Loading slips</h1>
          <p className="text-muted">Check each slip, then finalize it to take the stock out.</p>
        </div>
        <NewSlipButtons base="/admin" />
      </header>
      <div role="tablist" aria-label="Slip status" className="flex flex-wrap gap-2">
        {ADMIN_TABS.map((t) => (
          <button
            key={t.value || "all"}
            role="tab"
            type="button"
            aria-selected={status === t.value}
            onClick={() => setStatus(t.value)}
            className={cn(
              "h-11 rounded-control border px-4 font-medium transition-colors",
              status === t.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface hover:bg-surface-muted",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <SlipList scope="all" status={status} base="/admin" />
    </div>
  );
}

function NewSlipButtons({ base }: { base: "/admin" | "/staff" }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={`${base}/slips/new`} className="inline-flex h-12 items-center gap-2 rounded-control bg-primary px-5 font-medium text-primary-foreground hover:bg-primary-hover">
        <Plus className="size-5" aria-hidden /> Create slip
      </Link>
      <Link href={`${base}/slips/upload`} className="inline-flex h-12 items-center gap-2 rounded-control border border-border bg-surface px-5 font-medium hover:bg-surface-muted">
        <Upload className="size-5" aria-hidden /> Upload slip
      </Link>
    </div>
  );
}

function SlipList({ scope, status, base }: { scope: "mine" | "all"; status: SlipStatus | ""; base: string }) {
  const list = useSlipList(scope, status);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  if (list.isPending) {
    return (
      <div className="flex flex-col gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
    );
  }
  if (list.isError) {
    return (
      <div role="alert" className="flex items-center gap-3 rounded-card bg-danger-soft p-4 text-danger">
        <span className="flex-1">{list.error.message}</span>
        <Button variant="outline" onClick={() => void list.refetch()}>
          <RefreshCw className="size-4" aria-hidden /> Try again
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return <p className="rounded-card border border-dashed border-border p-8 text-center text-muted">No slips here.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {items.map((s) => (
          <SlipItem key={s.id} slip={s} href={`${base}/slips/${s.id}`} showCreator={scope === "all"} />
        ))}
      </ul>
      {list.hasNextPage && (
        <Button variant="outline" size="lg" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Load more
        </Button>
      )}
    </div>
  );
}

function SlipItem({ slip: s, href, showCreator }: { slip: SlipSummary; href: string; showCreator: boolean }) {
  return (
    <li>
      <Link href={href} className="block rounded-card focus-visible:outline-2 focus-visible:outline-ring">
        <Card className="flex items-center gap-3 p-4 hover:border-primary">
          <FileText className="size-6 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {s.slipNo}
              <SlipStatusBadge status={s.status} />
              {s.hasAttachment && (
                <span className="inline-flex items-center gap-1 text-xs font-normal text-muted">
                  <Paperclip className="size-3" aria-hidden /> photo/PDF
                </span>
              )}
            </p>
            <p className="truncate text-sm text-muted">
              {fmtDateTime(s.createdAt)}
              {showCreator && s.createdByName ? ` · ${s.createdByName}` : ""}
              {s.customerName ? ` · ${s.customerName}` : ""}
              {s.vehicleNo ? ` · ${s.vehicleNo}` : ""}
            </p>
          </div>
          <span className="shrink-0 text-sm text-muted">
            {s.lineCount} {s.lineCount === 1 ? "line" : "lines"}
          </span>
        </Card>
      </Link>
    </li>
  );
}
