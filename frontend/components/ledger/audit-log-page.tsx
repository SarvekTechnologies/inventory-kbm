"use client";

import { ScrollText } from "lucide-react";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useAuditLog } from "@/frontend/queries/ledger";

const GROUPS: { value: string; label: string }[] = [
  { value: "", label: "Everything" },
  { value: "slip.", label: "Loading slips" },
  { value: "stock.", label: "Stock changes" },
  { value: "products.", label: "Products added" },
  { value: "staff.", label: "Staff accounts" },
];

const ACTION_LABEL: Record<string, string> = {
  "slip.create": "Created a slip",
  "slip.update": "Edited a slip",
  "slip.submit": "Sent a slip to admin",
  "slip.cancel": "Cancelled a slip",
  "slip.reject": "Rejected a slip",
  "slip.finalize": "Finalized a slip",
  "slip.reverse": "Undid a slip",
  "stock.receive": "Received stock",
  "stock.adjust": "Corrected a stock count",
  "stock.transfer": "Moved stock between godowns",
  "products.import": "Added products from a list",
  "staff.create": "Created a login",
  "staff.update": "Changed a login",
  "staff.password_reset": "Reset a password",
};

function describe(action: string): string {
  return ACTION_LABEL[action] ?? action.replace(/[._]/g, " ");
}

/** Who did what, and when (admin only). */
export function AuditLogPage() {
  const [group, setGroup] = useState("");
  const log = useAuditLog(group);
  const items = log.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ScrollText className="size-6 text-primary" aria-hidden /> Activity log
          </h1>
          <p className="text-muted">Who did what, and when.</p>
        </div>
        <Select aria-label="Show" className="h-12 min-w-48 text-base" value={group} onChange={(e) => setGroup(e.target.value)}>
          {GROUPS.map((g) => (
            <option key={g.value} value={g.value}>
              {g.label}
            </option>
          ))}
        </Select>
      </header>
      {log.isPending ? (
        <Skeleton className="h-64" />
      ) : log.isError ? (
        <p role="alert" className="text-danger">
          {log.error.message}
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-card border border-dashed border-border p-8 text-center text-muted">Nothing recorded yet.</p>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {items.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
                <span>
                  <span className="font-medium">{e.actorName ?? "System"}</span> {describe(e.action).toLowerCase()}
                  {e.changes && typeof e.changes === "object" && !Array.isArray(e.changes) && "slip_no" in e.changes ? ` ${String(e.changes.slip_no)}` : ""}
                </span>
                <span className="text-sm text-muted">{new Date(e.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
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
    </div>
  );
}
