"use client";

import { ScrollText, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useToast } from "@/frontend/components/ui/toast";
import { AUDIT_GROUPS, describeAuditAction } from "@/frontend/lib/audit-format";
import { useAuditLog, useClearAuditLogs, useDeleteAuditLog, type AuditEntry } from "@/frontend/queries/ledger";
import { useOldSlipCleanup } from "@/frontend/queries/slips";
import { DATA_RETENTION_DAYS } from "@/shared/catalog";

/** Who did what, and when — shown for the last 5 days only (admin only). */
export function AuditLogPage() {
  const toast = useToast();
  const [group, setGroup] = useState("");
  const [deleting, setDeleting] = useState<AuditEntry | null>(null);
  const [clearingAll, setClearingAll] = useState(false);

  // Trigger the 5-day cleanup if not yet run this session.
  useOldSlipCleanup(true);

  const log = useAuditLog(group);
  const delOne = useDeleteAuditLog();
  const clearAll = useClearAuditLogs();
  const items = log.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ScrollText className="size-6 text-primary" aria-hidden /> Activity log
          </h1>
          <p className="text-muted">Who did what, and when — shown and kept for the last {DATA_RETENTION_DAYS} days only.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Show" className="h-12 min-w-48 text-base" value={group} onChange={(e) => setGroup(e.target.value)}>
            {AUDIT_GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </Select>
          {items.length > 0 && (
            <Button variant="outline" size="lg" className="text-danger" onClick={() => setClearingAll(true)}>
              <Trash2 className="size-4" aria-hidden /> Clear all
            </Button>
          )}
        </div>
      </header>
      {log.isPending ? (
        <Skeleton className="h-64" />
      ) : log.isError ? (
        <p role="alert" className="text-danger">
          {log.error.message}
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-card border border-dashed border-border p-8 text-center text-muted">
          Nothing recorded in the last {DATA_RETENTION_DAYS} days.
        </p>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {items.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-medium">{e.actorName ?? "System"}</span> {describeAuditAction(e.action).toLowerCase()}
                  </p>
                  {e.details.length > 0 && (
                    <p className="mt-0.5 text-sm text-muted">{e.details.join(" · ")}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-sm text-muted tabular-nums">
                    {new Date(e.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-danger"
                    aria-label="Delete audit entry permanently"
                    title="Delete permanently"
                    onClick={() => setDeleting(e)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {log.hasNextPage && (
        <Button variant="outline" size="lg" className="self-center" loading={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
          Load more
        </Button>
      )}

      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        dismissible={!delOne.isPending}
        title="Delete audit entry permanently?"
        description="This removes this activity entry from the database. This cannot be undone."
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={delOne.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={delOne.isPending}
              onClick={async () => {
                if (!deleting) return;
                try {
                  await delOne.mutateAsync(deleting.id);
                  toast.success("Audit entry deleted from database.");
                  setDeleting(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not delete entry.");
                }
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      />

      <Dialog
        open={clearingAll}
        onClose={() => setClearingAll(false)}
        dismissible={!clearAll.isPending}
        title="Clear all audit logs?"
        description="This permanently deletes all audit log entries from the database. Stock counts and slips are not affected."
        footer={
          <>
            <Button variant="outline" onClick={() => setClearingAll(false)} disabled={clearAll.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={clearAll.isPending}
              onClick={async () => {
                try {
                  const res = await clearAll.mutateAsync();
                  toast.success(`Cleared ${res.deleted} audit entries from database.`);
                  setClearingAll(false);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Could not clear audit log.");
                }
              }}
            >
              Delete all from database
            </Button>
          </>
        }
      />
    </div>
  );
}
