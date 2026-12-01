"use client";

import { ArrowLeft, CheckCircle2, Copy, Pencil, RotateCcw, TriangleAlert, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { cn } from "@/frontend/lib/cn";
import { useQueries } from "@tanstack/react-query";
import { useSlip, useSlipAction } from "@/frontend/queries/slips";
import { fetchProductBalances, stockKeys } from "@/frontend/queries/stock";
import { formatQuantity } from "@/shared/conversion";
import type { Slip, SlipLine } from "@/shared/slips";
import { balanceId, type StockShortage } from "@/shared/stock";
import { UNIT_LABEL } from "@/shared/units";
import { SlipEditor } from "./slip-editor";
import { fmtDateTime, SlipStatusBadge } from "./slip-status-badge";

export function SlipView({ id, mode }: { id: string; mode: "staff" | "admin" }) {
  const slip = useSlip(id);
  const [correcting, setCorrecting] = useState(false);
  const back = mode === "admin" ? "/admin/slips" : "/staff/slips";

  if (slip.isPending) return <Skeleton className="h-96" />;
  if (!slip.data) {
    return (
      <Card className="p-8 text-center text-sm">
        Slip not found.{" "}
        <Link href={back} className="text-primary underline">
          Back
        </Link>
      </Card>
    );
  }
  const s = slip.data;

  if (mode === "staff" && s.status === "draft") {
    return (
      <div className="flex flex-col gap-4">
        <Header slip={s} back={back} />
        <SlipEditor slip={s} mode="staff" onDone={() => slip.refetch()} />
      </div>
    );
  }
  if (mode === "admin" && correcting) {
    return (
      <div className="flex flex-col gap-4">
        <Header slip={s} back={back} />
        <p className="rounded-control bg-warning-soft px-3 py-2 text-sm text-warning">
          Correcting a submitted slip. The change is recorded in the audit log.
        </p>
        <SlipEditor
          slip={s}
          mode="admin"
          onDone={() => {
            setCorrecting(false);
            void slip.refetch();
          }}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Header slip={s} back={back} />
      <Details slip={s} mode={mode} onCorrect={() => setCorrecting(true)} />
    </div>
  );
}

function Header({ slip, back }: { slip: Slip; back: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Link href={back} className="inline-flex w-fit items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Loading slips
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-xl font-semibold tracking-tight sm:text-2xl">{slip.slipNumber}</h1>
        <SlipStatusBadge slip={slip} />
      </div>
      <p className="text-sm text-muted">
        By {slip.staffName} · {fmtDateTime(slip.createdAt)}
      </p>
    </div>
  );
}

/** Live availability per line for admins (lines on the same balance add up). */
function useAvailability(lines: SlipLine[], enabled: boolean) {
  const productIds = [...new Set(lines.map((l) => l.productId))];
  const results = useQueries({
    queries: productIds.map((pid) => ({
      queryKey: stockKeys.balances(pid),
      queryFn: () => fetchProductBalances(pid),
      enabled,
    })),
  });
  if (!enabled) return null;
  const available = new Map<string, number>();
  for (const r of results) for (const b of r.data ?? []) available.set(b.id, b.qtyMilli);
  const required = new Map<string, number>();
  for (const l of lines) {
    const k = balanceId(l.productId, l.godownId, l.batchId);
    required.set(k, (required.get(k) ?? 0) + l.qtyMilli);
  }
  return { available, required, loading: results.some((r) => r.isPending) };
}

function Details({ slip, mode, onCorrect }: { slip: Slip; mode: "staff" | "admin"; onCorrect: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnlineStatus();
  const action = useSlipAction(slip.id);
  const [dialog, setDialog] = useState<"finalize" | "reject" | "reverse" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [shortages, setShortages] = useState<StockShortage[]>([]);
  const isAdmin = mode === "admin";
  const availability = useAvailability(slip.lines, isAdmin && slip.status === "submitted");

  const shortKeys = new Set(
    availability
      ? [...availability.required].filter(([k, req]) => req > (availability.available.get(k) ?? 0)).map(([k]) => k)
      : [],
  );

  async function run(kind: "submit" | "cancel" | "duplicate" | "reject" | "finalize" | "reverse") {
    try {
      const res = await action.mutateAsync({ action: kind, body: kind === "reject" || kind === "reverse" ? { reason } : undefined });
      setDialog(null);
      setReason("");
      const msg = {
        submit: "Submitted.",
        cancel: "Slip cancelled.",
        duplicate: "Copied into a new draft.",
        reject: "Slip rejected.",
        finalize: "Slip finalized — stock deducted.",
        reverse: "Slip reversed — stock added back.",
      }[kind];
      toast.success(msg);
      if (kind === "duplicate") router.push(`/staff/slips/${res.id}`);
    } catch (error) {
      if (error instanceof ApiClientError && error.code === "insufficient-stock" && Array.isArray(error.details)) {
        setShortages(error.details as StockShortage[]);
        setDialog(null);
      }
      toast.error(error instanceof ApiClientError ? error.message : "Action failed.");
    }
  }

  const needsReason = dialog === "reject" || dialog === "reverse";

  return (
    <>
      {slip.status === "rejected" && slip.rejectionReason && (
        <p className="flex items-start gap-2 rounded-control bg-danger-soft px-3 py-2 text-sm text-danger">
          <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          Rejected by {slip.rejectedByName}: {slip.rejectionReason}
        </p>
      )}
      {slip.reversedAt && (
        <p className="flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-sm text-warning">
          <RotateCcw className="mt-0.5 size-4 shrink-0" aria-hidden />
          Reversed by {slip.reversedByName} on {fmtDateTime(slip.reversedAt)}: {slip.reversalReason}
        </p>
      )}
      {shortages.length > 0 && (
        <div className="rounded-control bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert className="size-4" aria-hidden /> Not enough stock — nothing was deducted:
          </p>
          <ul className="mt-1 list-disc pl-6">
            {shortages.map((s) => (
              <li key={`${s.productId}-${s.godownId}-${s.batchId}`}>
                {s.productName} at {s.godownName}
                {s.batchCode ? ` (batch ${s.batchCode})` : ""}: needs {formatQuantity(s.requiredMilli, s.primaryUnit)}, available{" "}
                {formatQuantity(s.availableMilli, s.primaryUnit)}
              </li>
            ))}
          </ul>
          <p className="mt-1">Reject the slip or correct the quantities, then finalize.</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Products ({slip.lines.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="divide-y divide-border">
              {slip.lines.map((l, i) => {
                const key = balanceId(l.productId, l.godownId, l.batchId);
                const short = shortKeys.has(key);
                const avail = availability?.available.get(key) ?? 0;
                return (
                  <li key={i} className={cn("flex items-start gap-3 py-3", short && "rounded-control bg-danger-soft px-2")}>
                    <span className="tabular mt-0.5 w-5 shrink-0 text-xs text-muted">{i + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{l.productName}</p>
                      <p className="truncate text-xs text-muted">
                        <span className="font-mono">{l.tileCode}</span> · {l.godownName} · {l.batchCode ? `Batch ${l.batchCode}` : "No batch"}
                      </p>
                      {availability && !availability.loading && (
                        <p className={cn("text-xs", short ? "font-medium text-danger" : "text-muted")}>
                          Available now: {formatQuantity(avail, l.primaryUnit)}
                          {short && " — not enough"}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="tabular text-sm font-semibold">
                        {l.entered.qty} {UNIT_LABEL[l.entered.unit].many}
                      </p>
                      {l.entered.unit !== l.primaryUnit && (
                        <p className="tabular text-xs text-muted">= {formatQuantity(l.qtyMilli, l.primaryUnit)}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted">Customer</dt>
                <dd>{slip.customerName || "—"}</dd>
                <dt className="text-muted">Vehicle</dt>
                <dd className="font-mono">{slip.vehicleNumber || "—"}</dd>
                <dt className="text-muted">Submitted</dt>
                <dd>{fmtDateTime(slip.submittedAt)}</dd>
                {slip.finalizedAt && (
                  <>
                    <dt className="text-muted">Finalized</dt>
                    <dd>
                      {fmtDateTime(slip.finalizedAt)} by {slip.finalizedByName}
                    </dd>
                  </>
                )}
                {slip.correctedByName && (
                  <>
                    <dt className="text-muted">Corrected</dt>
                    <dd>by {slip.correctedByName}</dd>
                  </>
                )}
              </dl>
              {slip.remarks && <p className="mt-3 text-sm whitespace-pre-wrap text-muted">{slip.remarks}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-col gap-2 pt-5">
              {isAdmin && slip.status === "submitted" && (
                <>
                  <Button onClick={() => setDialog("finalize")} disabled={!online || (availability?.loading ?? true) || shortKeys.size > 0}>
                    <CheckCircle2 className="size-4" aria-hidden /> Finalize & deduct stock
                  </Button>
                  {shortKeys.size > 0 && <p className="text-xs text-danger">Some lines exceed available stock.</p>}
                  <Button variant="outline" onClick={onCorrect} disabled={!online}>
                    <Pencil className="size-4" aria-hidden /> Correct lines
                  </Button>
                  <Button variant="ghost" onClick={() => setDialog("reject")} disabled={!online}>
                    <XCircle className="size-4" aria-hidden /> Reject
                  </Button>
                </>
              )}
              {isAdmin && slip.status === "finalized" && !slip.reversedAt && (
                <Button variant="outline" onClick={() => setDialog("reverse")} disabled={!online}>
                  <RotateCcw className="size-4" aria-hidden /> Reverse (add stock back)
                </Button>
              )}
              {!isAdmin && slip.status === "submitted" && (
                <Button variant="outline" onClick={() => setDialog("cancel")} disabled={!online}>
                  Cancel slip
                </Button>
              )}
              {!isAdmin && ["rejected", "cancelled", "finalized"].includes(slip.status) && (
                <Button variant="outline" onClick={() => run("duplicate")} loading={action.isPending} disabled={!online}>
                  <Copy className="size-4" aria-hidden /> Copy into new draft
                </Button>
              )}
              {!online && <p className="text-xs text-danger">Offline — actions are disabled.</p>}
              {slip.status === "submitted" && !isAdmin && (
                <p className="text-xs text-muted">Waiting for an administrator. Stock is only deducted when the slip is finalized.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        dismissible={!action.isPending}
        title={
          dialog === "finalize"
            ? `Finalize ${slip.slipNumber}?`
            : dialog === "reject"
              ? "Reject this slip?"
              : dialog === "reverse"
                ? "Reverse this slip?"
                : "Cancel this slip?"
        }
        description={
          dialog === "finalize"
            ? `Stock for all ${slip.lines.length} line(s) is deducted now. This can't be edited afterwards (only reversed).`
            : dialog === "reverse"
              ? "All quantities on this slip are added back to stock. The slip stays on record as reversed."
              : dialog === "cancel"
                ? "The slip is withdrawn. Stock is not affected."
                : "The staff member will see your reason. Stock is not affected."
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={action.isPending}>
              Back
            </Button>
            <Button
              variant={dialog === "finalize" ? "primary" : "danger"}
              loading={action.isPending}
              disabled={needsReason && reason.trim().length < 3}
              onClick={() => dialog && run(dialog)}
            >
              {dialog === "finalize" ? "Finalize" : dialog === "reject" ? "Reject" : dialog === "reverse" ? "Reverse" : "Cancel slip"}
            </Button>
          </>
        }
      >
        {needsReason && (
          <Field id="action-reason" label="Reason">
            <Textarea id="action-reason" data-autofocus="" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
        )}
      </Dialog>
    </>
  );
}
