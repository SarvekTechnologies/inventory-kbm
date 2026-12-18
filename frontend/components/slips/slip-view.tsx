"use client";

import { AlertTriangle, ArrowLeft, ExternalLink, FileText, ImageOff, Pencil, Trash2, ZoomIn } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { showQty } from "@/frontend/components/products/stock-actions";
import { GodownBoxSummaryTable } from "@/frontend/components/slips/slip-box-summary";
import { SlipEditor } from "@/frontend/components/slips/slip-editor";
import { SlipStatusBadge, fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { ImageLightbox } from "@/frontend/components/ui/image-lightbox";
import { Field } from "@/frontend/components/ui/input";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { ApiClientError } from "@/frontend/lib/api-client";
import { findAdjacentWaitingSlip, useAttachmentUrls, useDeleteSlip, useSlip, useSlipAction, useSlipStock, type SlipAction, type SlipDetail } from "@/frontend/queries/slips";
import { formatBoxes } from "@/shared/boxes";
import { formatQty } from "@/shared/catalog";
import { deductionSummary, isShortageList, summarizeSlipQuantities, type Shortage } from "@/shared/slips";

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

      {s.status === "uploading" && (
        <Notice tone="warning">This slip is still uploading. Check the upload status panel above to pause, retry, or track progress.</Notice>
      )}
      {s.status === "rejected" && s.rejectedReason && <Notice tone="danger">Rejected: {s.rejectedReason}</Notice>}
      {s.status === "reversed" && s.reversedReason && <Notice tone="warning">Undone: {s.reversedReason}</Notice>}

      {editing ? (
        // Uploaded slip: the photo stays next to the form while the admin types the tiles in.
        <div className={s.attachmentPath ? "grid items-start gap-5 lg:grid-cols-2" : "flex flex-col gap-5"}>
          {s.attachmentPath && (
            <div className="lg:sticky lg:top-4 lg:order-2">
              <Attachment slip={s} />
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-3">
            <Button variant="ghost" className="self-start" onClick={() => setEditing(false)}>
              Stop editing
            </Button>
            <SlipEditor area={area} slip={s} key={s.version} onSaved={() => setEditing(false)} />
          </div>
        </div>
      ) : (
        <>
          <Info slip={s} area={area} />
          {s.attachmentPath && <Attachment slip={s} />}
          {!s.attachmentPath && s.attachmentRemovedAt && (
            <p className="flex items-center gap-2 rounded-control border border-border px-4 py-3 text-muted">
              <ImageOff className="size-5 shrink-0" aria-hidden /> The uploaded photo was deleted on {fmtDateTime(s.attachmentRemovedAt)} (slip files are kept for 5 days). The tiles below are kept.
            </p>
          )}
          <Lines slip={s} />
          <Actions key={s.id} slip={s} area={area} onEdit={canEdit ? () => setEditing(true) : undefined} />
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
  const files = s.attachments;
  const allPaths = [
    ...files.map((f) => f.path),
    ...files.map((f) => f.previewPath).filter((p): p is string => Boolean(p)),
  ];
  const uniquePaths = [...new Set(allPaths)];
  const urls = useAttachmentUrls(uniquePaths);
  const urlFor = (path: string | null | undefined) => {
    if (!path || !urls.data) return null;
    const idx = uniquePaths.indexOf(path);
    return idx >= 0 ? (urls.data[idx] ?? null) : null;
  };
  const [shown, setShown] = useState(0);
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  const images = files.flatMap((f, i) => {
    const fullUrl = urlFor(f.path);
    return f.type === "image" && fullUrl ? [{ index: i, src: fullUrl, alt: `Slip ${s.slipNo}, photo ${i + 1}` }] : [];
  });
  const current = files[shown] ?? files[0];
  const currentUrl = urlFor(current?.path);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{files.length > 1 ? `Uploaded slip (${files.length} files)` : "Uploaded slip"}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {urls.isPending ? (
          <Skeleton className="h-64" />
        ) : urls.isError ? (
          <p className="text-danger">{urls.error.message}</p>
        ) : (
          <>
            {current?.type === "image" && currentUrl ? (
              <button
                type="button"
                onClick={() => setZoomAt(Math.max(0, images.findIndex((x) => x.index === shown)))}
                aria-label={`Show photo ${shown + 1} of slip ${s.slipNo} full screen`}
                className="cursor-zoom-in rounded-control border border-border bg-surface-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from a private bucket */}
                <img src={currentUrl} alt={`Photo ${shown + 1} of slip ${s.slipNo}`} loading="lazy" decoding="async" className="mx-auto max-h-[60dvh] w-full object-contain lg:max-h-[75dvh]" />
              </button>
            ) : current?.type === "pdf" && currentUrl ? (
              <a href={currentUrl} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-control border border-border p-4 font-medium text-primary underline">
                <FileText className="size-6" aria-hidden /> Open PDF {files.length > 1 ? shown + 1 : ""}
              </a>
            ) : null}
            {files.length > 1 && (
              <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="All files of this slip">
                {files.map((f, i) => (
                  <li key={f.path} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => setShown(i)}
                      aria-label={`Show file ${i + 1}`}
                      aria-current={i === shown ? "true" : undefined}
                      className={i === shown ? "size-16 overflow-hidden rounded-control border-2 border-primary bg-surface-muted" : "size-16 overflow-hidden rounded-control border border-border bg-surface-muted opacity-75 hover:opacity-100"}
                    >
                      {f.type === "image" && (urlFor(f.previewPath) ?? urlFor(f.path)) ? (
                        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from a private bucket
                        <img src={(urlFor(f.previewPath) ?? urlFor(f.path))!} alt="" loading="lazy" decoding="async" className="size-full object-contain" />
                      ) : (
                        <FileText className="m-auto size-6 text-muted" aria-hidden />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {current?.type === "image" && currentUrl && (
                <button type="button" onClick={() => setZoomAt(Math.max(0, images.findIndex((x) => x.index === shown)))} className="inline-flex items-center gap-2 font-medium text-primary underline">
                  <ZoomIn className="size-4" aria-hidden /> Zoom in
                </button>
              )}
              {currentUrl && (
                <a href={currentUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 font-medium text-primary underline">
                  <ExternalLink className="size-4" aria-hidden /> Open {current?.type === "pdf" ? "PDF" : "in a new tab"}
                </a>
              )}
            </div>
            <ImageLightbox open={zoomAt !== null} onClose={() => setZoomAt(null)} images={images} startIndex={zoomAt ?? 0} caption={`Slip ${s.slipNo}`} />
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
  const router = useRouter();
  const toast = useToast();
  const act = useSlipAction();
  const del = useDeleteSlip();
  const [confirm, setConfirm] = useState<SlipAction | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reason, setReason] = useState("");
  const [shortages, setShortages] = useState<Shortage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const admin = area === "admin";
  const canFinalize = admin && (s.status === "submitted" || s.status === "draft") && s.lines.length > 0;
  const stock = useSlipStock(
    s.lines.map((l) => l.productId),
    canFinalize || confirm === "finalize",
  );
  const preview = stock.data ? deductionSummary(s.lines, stock.data) : null;
  const shortRows = preview?.filter((r) => r.short) ?? [];
  const previewShort = shortRows.length > 0;
  const shortGodownIds = new Set(shortRows.map((r) => r.godownId));
  const boxSummary = summarizeSlipQuantities(
    s.lines.map((l) => ({
      godownId: l.godownId,
      godownName: l.godownName,
      stockUnit: l.stockUnit,
      unit: l.unit,
      piecesPerBox: l.piecesPerBox,
      qty: l.qty,
    })),
  );

  const available: SlipAction[] = [];
  if (canFinalize) available.push("finalize");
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
      if (admin && action === "finalize" && s.status === "submitted") {
        try {
          const next = await findAdjacentWaitingSlip(s.createdAt, s.id);
          if (next) {
            toast.success(`Slip ${res.slip_no} finalized — moving to ${next.slipNo}.`);
            router.replace(`/admin/slips/${next.id}`);
            return;
          }
          toast.success(`Slip ${res.slip_no} finalized. All waiting slips are done!`);
          return;
        } catch {
          // Fall back to standard message if adjacent lookup fails.
        }
      }
      toast.success(`Slip ${res.slip_no}: done.`);
    } catch (err) {
      setConfirm(null);
      if (err instanceof ApiClientError && err.code === "insufficient-stock" && isShortageList(err.details)) setShortages(err.details);
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  async function runDelete() {
    setError(null);
    try {
      await del.mutateAsync(s.id);
      setConfirmDelete(false);
      toast.success(`Slip ${s.slipNo} permanently deleted from database.`);
      router.replace(`/${area}/slips`);
    } catch (err) {
      setConfirmDelete(false);
      setError(err instanceof Error ? err.message : "Could not delete slip.");
    }
  }

  if (!admin && available.length === 0 && !onEdit && s.lines.length === 0) return null;
  const c = confirm ? CONFIRM[confirm] : null;
  return (
    <div className="flex flex-col gap-4">
      {s.lines.length > 0 && (
        <GodownBoxSummaryTable
          summary={boxSummary}
          shortGodownIds={canFinalize ? shortGodownIds : undefined}
          subtitle={canFinalize ? "Boxes to be deducted from each godown on finalization." : "Total boxes grouped by godown."}
        />
      )}
      {canFinalize && previewShort && (
        <div role="alert" className="flex flex-col gap-1.5 rounded-control border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            Insufficient godown stock — edit the slip or receive stock before finalizing:
          </p>
          <ul className="list-inside list-disc tabular-nums">
            {shortRows.map((r) => {
              const p = { unit: r.unit, piecesPerBox: r.piecesPerBox };
              return (
                <li key={`${r.productId}-${r.godownId}`}>
                  <strong>{r.tileCode}</strong> in {r.godownName}: need {r.take !== null ? showQty(r.take, p) : "?"}, only {showQty(r.available, p)} free
                  {r.after !== null ? ` (short by ${showQty(-r.after, p)})` : ""}
                </li>
              );
            })}
          </ul>
        </div>
      )}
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
      {(available.length > 0 || Boolean(onEdit) || admin) && (
        <div className="flex flex-wrap gap-2">
          {available.map((a) => (
            <Button
              key={a}
              size="lg"
              variant={a === "finalize" || a === "submit" ? "primary" : "outline"}
              className={CONFIRM[a].danger ? "text-danger" : undefined}
              disabled={a === "finalize" && (stock.isPending || previewShort)}
              onClick={() => {
                if (a === "finalize") void stock.refetch();
                setConfirm(a);
              }}
            >
              {CONFIRM[a].button}
            </Button>
          ))}
          {onEdit && (
            <Button size="lg" variant="outline" onClick={onEdit}>
              <Pencil className="size-4" aria-hidden /> {s.lines.length === 0 && admin ? "Type in the tiles" : "Edit slip"}
            </Button>
          )}
          {admin && (
            <Button size="lg" variant="ghost" className="ml-auto text-danger" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" aria-hidden /> Delete permanently
            </Button>
          )}
        </div>
      )}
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
              <Button
                variant={c?.danger ? "danger" : "primary"}
                loading={act.isPending}
                disabled={(Boolean(c?.reason) && reason.trim().length < 3) || (confirm === "finalize" && (stock.isPending || previewShort))}
                onClick={() => void run(confirm)}
              >
                {c?.button}
              </Button>
            </>
          )
        }
      >
        {confirm === "finalize" && (
          <div className="flex flex-col gap-4">
            <GodownBoxSummaryTable
              summary={boxSummary}
              shortGodownIds={shortGodownIds}
              title="Godown-wise deduction summary"
              compact
            />
            <DeductionPreview loading={stock.isPending} error={stock.error?.message ?? null} rows={preview} />
          </div>
        )}
        {c?.reason && (
          <Field id="slip-reason" label="Reason">
            <Textarea id="slip-reason" data-autofocus className="text-base" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </Dialog>
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        dismissible={!del.isPending}
        title={`Delete ${s.slipNo} permanently?`}
        description={
          s.status === "finalized"
            ? "This permanently deletes this slip, its lines, its stock ledger rows, and any uploaded files from the database. Godown stock stays as it is now — use 'Undo slip' first if you want to return stock."
            : "This permanently deletes this slip, its lines, and any uploaded files from the database. This cannot be undone."
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(false)} disabled={del.isPending}>
              Go back
            </Button>
            <Button variant="danger" loading={del.isPending} onClick={() => void runDelete()}>
              Delete from database
            </Button>
          </>
        }
      />
    </div>
  );
}

/** Finalize preview: what comes out of each godown, and what is left after. */
function DeductionPreview({ loading, error, rows }: { loading: boolean; error: string | null; rows: ReturnType<typeof deductionSummary> | null }) {
  if (loading) return <Skeleton className="h-24" />;
  if (error || !rows) return <p className="text-danger">{error ?? "Could not load the stock."}</p>;
  const short = rows.filter((r) => r.short).length;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-semibold">Stock that will be taken out</h3>
      <ul className="flex flex-col divide-y divide-border rounded-control border border-border" aria-label="Stock deduction summary">
        {rows.map((r) => {
          const p = { unit: r.unit, piecesPerBox: r.piecesPerBox };
          return (
            <li key={`${r.productId}-${r.godownId}`} className={r.short ? "bg-danger-soft px-3 py-2.5" : "px-3 py-2.5"}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">
                  {r.tileCode} <span className="font-normal text-muted">· {r.godownName}</span>
                </span>
                <span className="font-semibold tabular-nums">{r.take === null ? "?" : `− ${showQty(r.take, p)}`}</span>
              </div>
              <p className={r.short ? "text-sm font-medium text-danger tabular-nums" : "text-sm text-muted tabular-nums"}>
                {r.take === null
                  ? "This line's unit can't be converted for this tile."
                  : r.short
                    ? `Only ${showQty(r.available, p)} free here — short by ${showQty(-(r.after ?? 0), p)}.`
                    : `Free now ${showQty(r.available, p)} → left after ${showQty(r.after ?? 0, p)}`}
              </p>
            </li>
          );
        })}
      </ul>
      {short > 0 ? (
        <p role="alert" className="flex items-center gap-2 font-medium text-danger">
          <AlertTriangle className="size-5 shrink-0" aria-hidden /> Not enough stock for {short} line{short === 1 ? "" : "s"}. Edit the slip or add stock first.
        </p>
      ) : (
        <p className="text-sm text-muted">Pieces kept on display are not counted. The stock is checked again when you finalize.</p>
      )}
    </div>
  );
}
