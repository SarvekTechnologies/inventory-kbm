"use client";

import { AlertTriangle, ArrowLeft, ExternalLink, Pencil } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { SlipEditor } from "@/frontend/components/slips/slip-editor";
import { SlipStatusBadge, fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { Field } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { ApiClientError } from "@/frontend/lib/api-client";
import { useAttachmentUrl, useSlip, useSlipAction, type SlipAction, type SlipDetail } from "@/frontend/queries/slips";
import { formatBoxes } from "@/shared/boxes";
import { formatQty } from "@/shared/catalog";
import { isShortageList, type Shortage } from "@/shared/slips";

const CONFIRM: Record<SlipAction, { title: string; body: string; button: string; reason?: boolean; danger?: boolean }> = {
  submit: { title: "Send this slip to the admin?", body: "You can still cancel it until the admin finalizes it.", button: "Send to admin" },
  cancel: { title: "Cancel this slip?", body: "The slip will be closed. Stock is not changed.", button: "Cancel slip", danger: true },
  finalize: {
    title: "Finalize this slip?",
    body: "The stock on this slip will be taken out of the godowns now. If any line doesn't have enough stock, nothing is taken out.",
    button: "Finalize and take out stock",
  },
  reject: { title: "Reject this slip?", body: "The staff member will see your reason. Stock is not changed.", button: "Reject", reason: true, danger: true },
  reverse: {
    title: "Undo this finalized slip?",
    body: "The stock taken out by this slip will be put back into the same godowns.",
    button: "Undo slip",
    reason: true,
    danger: true,
  },
};

export function SlipView({ id, area }: { id: string; area: "admin" | "staff" }) {
  const slip = useSlip(id);
  const [editing, setEditing] = useState(false);
  if (slip.isPending) return <Skeleton className="h-96" />;
  if (slip.isError) return <p role="alert" className="text-danger">{slip.error.message}</p>;
  if (!slip.data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p>{area === "staff" ? "This slip was not found. You can see your slips from the last 2 days." : "This slip was not found."}</p>
        <Link href={`/${area}/slips`} className="font-medium text-primary underline">
          Back to slips
        </Link>
      </div>
    );
  }
  const s = slip.data;
  const canEdit = s.status === "draft" || (area === "admin" && s.status === "submitted");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <Link href={`/${area}/slips`} className="inline-flex h-12 items-center gap-2 rounded-control border border-border px-4 font-medium hover:bg-surface-muted">
          <ArrowLeft className="size-5" aria-hidden /> Slips
        </Link>
        <h1 className="text-2xl font-semibold">{s.slipNo}</h1>
        <SlipStatusBadge status={s.status} />
      </header>

      {s.status === "rejected" && s.rejectedReason && <Notice tone="danger">Rejected: {s.rejectedReason}</Notice>}
      {s.status === "reversed" && s.reversedReason && <Notice tone="warning">Undone: {s.reversedReason}</Notice>}

      {editing ? (
        <>
          <Button variant="ghost" className="self-start" onClick={() => setEditing(false)}>
            Stop editing
          </Button>
          <SlipEditor area={area} slip={s} key={s.version} onSaved={() => setEditing(false)} />
        </>
      ) : (
        <>
          <Info slip={s} area={area} />
          {s.attachmentPath && <Attachment slip={s} />}
          <Lines slip={s} />
          <Actions slip={s} area={area} onEdit={canEdit ? () => setEditing(true) : undefined} />
        </>
      )}
    </div>
  );
}

function Notice({ tone, children }: { tone: "danger" | "warning"; children: React.ReactNode }) {
  return (
    <p role="status" className={tone === "danger" ? "rounded-control bg-danger-soft px-4 py-3 text-danger" : "rounded-control bg-warning-soft px-4 py-3 text-warning"}>
      {children}
    </p>
  );
}

function Info({ slip: s, area }: { slip: SlipDetail; area: "admin" | "staff" }) {
  const rows: [string, string | null][] = [
    ["Created", `${fmtDateTime(s.createdAt)}${area === "admin" && s.createdByName ? ` by ${s.createdByName}` : ""}`],
    ["Customer", s.customerName],
    ["Vehicle", s.vehicleNo],
    ["Notes", s.notes],
    ["Finalized", s.finalizedAt ? `${fmtDateTime(s.finalizedAt)}${s.finalizedByName ? ` by ${s.finalizedByName}` : ""}` : null],
  ];
  return (
    <Card className="p-4">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[8rem_1fr]">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
      </dl>
    </Card>
  );
}

function Attachment({ slip: s }: { slip: SlipDetail }) {
  const url = useAttachmentUrl(s.attachmentPath);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Uploaded slip</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {url.isPending ? (
          <Skeleton className="h-64" />
        ) : url.isError ? (
          <p className="text-danger">{url.error.message}</p>
        ) : (
          <>
            {s.attachmentType === "image" && (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from a private bucket
              <img src={url.data} alt={`Photo of slip ${s.slipNo}`} className="max-h-[32rem] w-full rounded-control border border-border object-contain" />
            )}
            <a href={url.data} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-medium text-primary underline">
              <ExternalLink className="size-4" aria-hidden /> Open {s.attachmentType === "pdf" ? "PDF" : "full photo"}
            </a>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Lines({ slip: s }: { slip: SlipDetail }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tiles</CardTitle>
      </CardHeader>
      <CardContent>
        {s.lines.length === 0 ? (
          <p className="text-muted">{s.attachmentPath ? "No tiles typed in yet. The admin adds them from the uploaded slip." : "No tiles."}</p>
        ) : (
          <ol className="divide-y divide-border">
            {s.lines.map((l) => (
              <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <span>
                  <span className="font-semibold">
                    {l.lineNo}. {l.tileCode}
                  </span>
                  <span className="block text-sm text-muted">
                    {l.companyName} · {l.sizeLabel} · {l.godownName}
                  </span>
                </span>
                <span className="text-right font-semibold tabular-nums">
                  {l.unit === "piece" && l.piecesPerBox ? (
                    <>
                      {formatBoxes(l.qty, l.piecesPerBox)}
                      <span className="block text-sm font-normal text-muted">{formatQty(l.qty, "piece")}</span>
                    </>
                  ) : (
                    formatQty(l.qty, l.unit)
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function Actions({ slip: s, area, onEdit }: { slip: SlipDetail; area: "admin" | "staff"; onEdit?: () => void }) {
  const toast = useToast();
  const act = useSlipAction();
  const [confirm, setConfirm] = useState<SlipAction | null>(null);
  const [reason, setReason] = useState("");
  const [shortages, setShortages] = useState<Shortage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const admin = area === "admin";
  const available: SlipAction[] = [];
  if (admin && (s.status === "submitted" || s.status === "draft") && s.lines.length > 0) available.push("finalize");
  if (s.status === "draft") available.push("submit");
  if (admin && s.status === "submitted") available.push("reject");
  if (s.status === "draft" || s.status === "submitted") available.push("cancel");
  if (admin && s.status === "finalized") available.push("reverse");

  async function run(action: SlipAction) {
    setError(null);
    setShortages(null);
    try {
      const res = await act.mutateAsync({ action, id: s.id, version: s.version, reason: reason.trim() });
      setConfirm(null);
      setReason("");
      toast.success(`Slip ${res.slip_no}: done.`);
    } catch (err) {
      setConfirm(null);
      if (err instanceof ApiClientError && err.code === "insufficient-stock" && isShortageList(err.details)) setShortages(err.details);
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  if (available.length === 0 && !onEdit) return null;
  const c = confirm ? CONFIRM[confirm] : null;
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <div role="alert" className="flex flex-col gap-2 rounded-control bg-danger-soft px-4 py-3 text-danger">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-5" aria-hidden /> {error}
          </p>
          {shortages && (
            <ul className="list-inside list-disc">
              {shortages.map((x) => (
                <li key={`${x.product_id}-${x.godown_id}`}>
                  {x.tile_code} in {x.godown}: need {formatQty(Number(x.needed), x.unit)}, only {formatQty(Number(x.available), x.unit)} free there
                  {Number(x.on_display ?? 0) > 0 ? ` (${formatQty(Number(x.on_display), x.unit)} more on display)` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {available.map((a) => (
          <Button key={a} size="lg" variant={a === "finalize" || a === "submit" ? "primary" : "outline"} className={CONFIRM[a].danger ? "text-danger" : undefined} onClick={() => setConfirm(a)}>
            {CONFIRM[a].button}
          </Button>
        ))}
        {onEdit && (
          <Button size="lg" variant="outline" onClick={onEdit}>
            <Pencil className="size-4" aria-hidden /> {s.lines.length === 0 && admin ? "Type in the tiles" : "Edit slip"}
          </Button>
        )}
      </div>
      <Dialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        dismissible={!act.isPending}
        title={c?.title ?? ""}
        description={c?.body}
        footer={
          confirm && (
            <>
              <Button variant="outline" onClick={() => setConfirm(null)} disabled={act.isPending}>
                Go back
              </Button>
              <Button variant={c?.danger ? "danger" : "primary"} loading={act.isPending} disabled={Boolean(c?.reason) && reason.trim().length < 3} onClick={() => void run(confirm)}>
                {c?.button}
              </Button>
            </>
          )
        }
      >
        {c?.reason && (
          <Field id="slip-reason" label="Reason">
            <Textarea id="slip-reason" data-autofocus className="text-base" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </Dialog>
    </div>
  );
}
