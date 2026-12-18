"use client";

import { FileText, Paperclip, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SlipStatusBadge, fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { cn } from "@/frontend/lib/cn";
import { useDeleteSlip, useSlipList, type SlipSummary } from "@/frontend/queries/slips";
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
  const toast = useToast();
  const list = useSlipList(scope, status);
  const del = useDeleteSlip();
  const [deleting, setDeleting] = useState<SlipSummary | null>(null);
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
          <SlipItem
            key={s.id}
            slip={s}
            href={`${base}/slips/${s.id}`}
            showCreator={scope === "all"}
            onDelete={scope === "all" ? () => setDeleting(s) : undefined}
          />
        ))}
      </ul>
      {list.hasNextPage && (
        <Button variant="outline" size="lg" className="self-center" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Load more
        </Button>
      )}
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        dismissible={!del.isPending}
        title={deleting ? `Delete ${deleting.slipNo} permanently?` : ""}
        description={
          deleting?.status === "finalized"
            ? "This permanently deletes the slip, its lines, its stock ledger rows, and any uploaded files from the database. Current godown stock does NOT change."
            : "This permanently deletes this slip, its lines, and any uploaded files from the database. This cannot be undone."
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={del.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={async () => {
                if (!deleting) return;
                try {
                  await del.mutateAsync(deleting.id);
                  toast.success(`Slip ${deleting.slipNo} deleted from database.`);
                  setDeleting(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not delete slip.");
                  setDeleting(null);
                }
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      />
    </div>
  );
}

function SlipItem({
  slip: s,
  href,
  showCreator,
  onDelete,
}: {
  slip: SlipSummary;
  href: string;
  showCreator: boolean;
  onDelete?: () => void;
}) {
  return (
    <li>
      <Card className="flex items-center gap-2 p-2 hover:border-primary">
        <Link href={href} className="flex min-w-0 flex-1 items-start gap-3 rounded-control p-2 focus-visible:outline-2 focus-visible:outline-ring sm:items-center">
          <FileText className="mt-0.5 size-6 shrink-0 text-primary sm:mt-0" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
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
              <p className="break-words text-sm text-muted">
                {fmtDateTime(s.createdAt)}
                {showCreator && s.createdByName ? ` · ${s.createdByName}` : ""}
                {s.customerName ? ` · ${s.customerName}` : ""}
                {s.vehicleNo ? ` · ${s.vehicleNo}` : ""}
              </p>
            </div>
            <span className="text-xs text-muted sm:shrink-0 sm:text-sm">
              {s.lineCount} {s.lineCount === 1 ? "line" : "lines"}
            </span>
          </div>
        </Link>
        {onDelete && (
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 text-danger"
            aria-label={`Delete ${s.slipNo} permanently`}
            title="Delete permanently"
            onClick={onDelete}
          >
            <Trash2 className="size-4" aria-hidden />
          </Button>
        )}
      </Card>
    </li>
  );
}
