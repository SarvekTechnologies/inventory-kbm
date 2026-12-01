"use client";

import { ScrollText } from "lucide-react";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { useAuditLog } from "@/frontend/queries/ledger";
import { useStaffList } from "@/frontend/queries/staff";

const TARGETS = [
  ["", "Everything"],
  ["products", "Products & stock"],
  ["loadingSlips", "Loading slips"],
  ["users", "Accounts"],
  ["companies", "Companies"],
  ["categories", "Categories"],
  ["sizes", "Sizes"],
  ["godowns", "Godowns"],
  ["batches", "Batches"],
] as const;

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Read-only audit trail of every administrative and stock action. */
export function AuditLogPage() {
  const [targetType, setTargetType] = useState("");
  const [actorId, setActorId] = useState("");
  const q = useAuditLog({ targetType, actorId });
  const staff = useStaffList();
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
          <ScrollText className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
          <p className="text-sm text-muted">Who did what and when. Written by the server; cannot be edited.</p>
        </div>
      </div>
      <Card className="grid gap-2 p-3 sm:grid-cols-2">
        <Select aria-label="Area" value={targetType} onChange={(e) => setTargetType(e.target.value)}>
          {TARGETS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
        <Select aria-label="Person" value={actorId} onChange={(e) => setActorId(e.target.value)}>
          <option value="">Anyone</option>
          {(staff.data ?? []).map((s) => (
            <option key={s.uid} value={s.uid}>
              {s.displayName}
            </option>
          ))}
        </Select>
      </Card>
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted">No entries.</Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border">
            {items.map((a) => (
              <li key={a.id} className="px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold">{a.action}</span>
                  <span className="text-xs text-muted">
                    {a.actorName ?? "system"} · {a.at ? new Date(a.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : ""}
                  </span>
                </div>
                {a.changes && (
                  <ul className="mt-1 text-xs text-muted">
                    {Object.entries(a.changes).map(([k, v]) => (
                      <li key={k} className="truncate">
                        {k}: {fmt(v.from)} → {fmt(v.to)}
                      </li>
                    ))}
                  </ul>
                )}
                {a.meta && Object.keys(a.meta).length > 0 && (
                  <p className="mt-1 truncate text-xs text-muted">
                    {Object.entries(a.meta)
                      .map(([k, v]) => `${k}: ${fmt(v)}`)
                      .join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {q.hasNextPage && (
        <Button variant="outline" className="self-center" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
          Load more
        </Button>
      )}
    </div>
  );
}
