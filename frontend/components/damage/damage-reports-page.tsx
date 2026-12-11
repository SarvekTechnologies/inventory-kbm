"use client";

import { AlertTriangle, ImageIcon, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { qtyText } from "@/frontend/components/display/display-shared";
import { ProductThumb } from "@/frontend/components/products/product-thumb";
import { fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Dialog } from "@/frontend/components/ui/dialog";
import { ImageLightbox } from "@/frontend/components/ui/image-lightbox";
import { Field } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { Textarea } from "@/frontend/components/ui/textarea";
import { useToast } from "@/frontend/components/ui/toast";
import { useInView } from "@/frontend/hooks/use-in-view";
import {
  DAMAGE_STATUS_LABEL,
  DAMAGE_STATUS_TONE,
  useDamageAction,
  useDamageReports,
  useDeleteDamageReport,
  type DamageAction,
  type DamageReport,
  type DamageStatus,
} from "@/frontend/queries/damage";
import { useProductStock } from "@/frontend/queries/inventory";
import { useMasterList } from "@/frontend/queries/master-data";
import { productImageUrl } from "@/frontend/queries/product-photos";
import { useAttachmentUrls } from "@/frontend/queries/slips";

/** Admin: every report, by godown and status. Staff: their own reports. */
export function DamageReportsList({ area }: { area: "admin" | "staff" }) {
  const admin = area === "admin";
  const [status, setStatus] = useState<DamageStatus | "all">(admin ? "pending" : "all");
  const [godownId, setGodownId] = useState("");
  const godowns = useMasterList("godowns").data ?? [];
  const reports = useDamageReports({ status, godownId });

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <Field id="dr-status" label="Show">
          <Select id="dr-status" className="h-12 text-base" value={status} onChange={(e) => setStatus(e.target.value as DamageStatus | "all")}>
            <option value="pending">Waiting for admin</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Withdrawn</option>
            <option value="all">All reports</option>
          </Select>
        </Field>
        {admin && (
          <Field id="dr-godown" label="Godown">
            <Select id="dr-godown" className="h-12 text-base" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
              <option value="">All godowns</option>
              {godowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      {reports.isPending ? (
        <Skeleton className="h-40" />
      ) : reports.isError ? (
        <p role="alert" className="text-danger">
          {reports.error.message}
        </p>
      ) : reports.data.length === 0 ? (
        <Card className="p-6 text-muted">{status === "pending" ? "No damage reports waiting. 🎉" : "No damage reports here."}</Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Damage reports">
          {reports.data.map((r) => (
            <li key={r.id}>
              <ReportCard report={r} area={area} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportCard({ report: r, area }: { report: DamageReport; area: "admin" | "staff" }) {
  const admin = area === "admin";
  const toast = useToast();
  const del = useDeleteDamageReport();
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <ProductThumb src={productImageUrl(r.imagePath)} alt="" className="size-14" zoomSrc={productImageUrl(r.imagePath, "full")} zoomCaption={r.tileCode} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{r.reportNo}</span>
            <Badge tone={DAMAGE_STATUS_TONE[r.status]}>{DAMAGE_STATUS_LABEL[r.status]}</Badge>
          </p>
          <p className="text-lg font-semibold">
            {admin ? (
              <Link href={`/admin/products/${r.productId}`} className="hover:text-primary hover:underline">
                {r.tileCode}
              </Link>
            ) : (
              r.tileCode
            )}{" "}
            <span className="text-base font-normal text-muted">
              · {r.companyName} · {r.sizeLabel}
            </span>
          </p>
          <p className="text-sm text-muted">
            {r.godownName} · reported {fmtDateTime(r.createdAt)}
            {admin && r.reportedByName ? ` by ${r.reportedByName}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-start gap-2">
          <p className="text-right text-lg font-semibold text-danger tabular-nums">{qtyText(r.qty, r)}</p>
          {admin && (
            <Button
              variant="ghost"
              size="icon"
              className="text-danger"
              aria-label={`Delete ${r.reportNo} permanently`}
              title="Delete permanently"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <p className="rounded-control bg-surface-muted px-3 py-2">{r.reason}</p>
      {r.photoPaths.length > 0 && <ReportPhotos report={r} />}
      {r.decidedAt && r.status !== "pending" && (
        <p className="text-sm text-muted">
          {DAMAGE_STATUS_LABEL[r.status]} {fmtDateTime(r.decidedAt)}
          {r.decidedByName ? ` by ${r.decidedByName}` : ""}
          {r.decisionNote ? ` — ${r.decisionNote}` : ""}
        </p>
      )}
      {r.status === "pending" && <ReportActions report={r} admin={admin} />}

      {admin && (
        <Dialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          dismissible={!del.isPending}
          title={`Delete ${r.reportNo} permanently?`}
          description={
            r.status === "approved"
              ? "This permanently removes this damage report and its photos from the database. Damaged stock counts in godowns stay as they are now."
              : "This permanently deletes this damage report and its photos from the database. This cannot be undone."
          }
          footer={
            <>
              <Button variant="outline" onClick={() => setConfirmDelete(false)} disabled={del.isPending}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={del.isPending}
                onClick={async () => {
                  try {
                    await del.mutateAsync(r.id);
                    toast.success(`${r.reportNo} deleted from database.`);
                    setConfirmDelete(false);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not delete report.");
                  }
                }}
              >
                Delete permanently
              </Button>
            </>
          }
        />
      )}
    </Card>
  );
}

function ReportPhotos({ report: r }: { report: DamageReport }) {
  const [ref, inView] = useInView<HTMLDivElement>("120px");
  const urls = useAttachmentUrls(r.photoPaths, inView);
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  if (!inView || urls.isPending) {
    return (
      <div ref={ref}>
        <Skeleton className="h-20" />
      </div>
    );
  }
  if (urls.isError) return <p className="text-sm text-danger">{urls.error.message}</p>;
  const images = (urls.data ?? []).flatMap((src, i) => (src ? [{ src, alt: `${r.reportNo} photo ${i + 1}` }] : []));
  return (
    <div ref={ref}>
      <ul className="flex gap-2 overflow-x-auto pb-1" aria-label={`Photos of ${r.reportNo}`}>
        {images.map((img, i) => (
          <li key={img.src} className="shrink-0">
            <button
              type="button"
              onClick={() => setZoomAt(i)}
              aria-label={`Show photo ${i + 1} full screen`}
              className="size-20 cursor-zoom-in overflow-hidden rounded-control border border-border bg-surface-muted hover:ring-2 hover:ring-primary focus-visible:outline-2 focus-visible:outline-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from a private bucket */}
              <img src={img.src} alt={img.alt} loading="lazy" decoding="async" className="size-full object-contain" />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 flex items-center gap-1 text-xs text-muted">
        <ImageIcon className="size-3.5" aria-hidden /> {images.length} photo{images.length === 1 ? "" : "s"} — tap to enlarge
      </p>
      <ImageLightbox open={zoomAt !== null} onClose={() => setZoomAt(null)} images={images} startIndex={zoomAt ?? 0} caption={`${r.reportNo} · ${r.tileCode}`} />
    </div>
  );
}

const CONFIRM: Record<DamageAction, { title: string; button: string; note?: "required" | "optional"; danger?: boolean }> = {
  approve: { title: "Approve this damage report?", button: "Approve — mark damaged", note: "optional" },
  reject: { title: "Reject this damage report?", button: "Reject", note: "required", danger: true },
  cancel: { title: "Withdraw this report?", button: "Withdraw report", danger: true },
};

function ReportActions({ report: r, admin }: { report: DamageReport; admin: boolean }) {
  const toast = useToast();
  const act = useDamageAction();
  const [confirm, setConfirm] = useState<DamageAction | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const stock = useProductStock(confirm === "approve" ? r.productId : null);
  const here = stock.data?.find((s) => s.godownId === r.godownId);
  const good = here ? here.qty - here.displayQty : 0;
  const short = confirm === "approve" && stock.data !== undefined && good < r.qty;

  async function run(action: DamageAction) {
    setError(null);
    try {
      const res = await act.mutateAsync({ action, id: r.id, version: r.version, note: note.trim() });
      toast.success(`${res.report_no}: ${action === "approve" ? "approved — stock moved to damaged" : action === "reject" ? "rejected" : "withdrawn"}.`);
      setConfirm(null);
      setNote("");
    } catch (err) {
      setConfirm(null);
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  const actions: DamageAction[] = admin ? ["approve", "reject"] : ["cancel"];
  const c = confirm ? CONFIRM[confirm] : null;
  return (
    <div className="flex flex-col gap-2">
      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-control bg-danger-soft px-3 py-2 text-danger">
          <AlertTriangle className="size-5 shrink-0" aria-hidden /> {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button key={a} size="lg" variant={a === "approve" ? "primary" : "outline"} className={CONFIRM[a].danger ? "text-danger" : undefined} onClick={() => setConfirm(a)}>
            {a === "approve" ? "Approve" : a === "reject" ? "Reject" : "Withdraw"}
          </Button>
        ))}
      </div>
      <Dialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        dismissible={!act.isPending}
        title={c?.title ?? ""}
        description={confirm === "approve" ? "The damaged quantity leaves good stock and is kept apart as damaged in this godown. It can't be loaded on slips." : undefined}
        footer={
          confirm && (
            <>
              <Button variant="outline" onClick={() => setConfirm(null)} disabled={act.isPending}>
                Go back
              </Button>
              <Button
                variant={c?.danger ? "danger" : "primary"}
                loading={act.isPending}
                disabled={(c?.note === "required" && note.trim().length < 3) || (confirm === "approve" && (stock.isPending || short))}
                onClick={() => void run(confirm)}
              >
                {c?.button}
              </Button>
            </>
          )
        }
      >
        <div className="flex flex-col gap-3">
          {confirm === "approve" &&
            (stock.isPending ? (
              <Skeleton className="h-16" />
            ) : (
              <dl className="grid grid-cols-3 gap-2 rounded-control border border-border p-3 text-center text-sm">
                <div>
                  <dt className="text-muted">Good now</dt>
                  <dd className="font-semibold tabular-nums">{qtyText(good, r)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Damaged</dt>
                  <dd className="font-semibold text-danger tabular-nums">− {qtyText(r.qty, r)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Good after</dt>
                  <dd className={short ? "font-semibold text-danger tabular-nums" : "font-semibold tabular-nums"}>{short ? "not enough" : qtyText(good - r.qty, r)}</dd>
                </div>
              </dl>
            ))}
          {short && <p className="text-danger">{r.godownName} has only {qtyText(good, r)} of good stock. Reject the report or correct the count first.</p>}
          {c?.note && (
            <Field id={`dr-note-${r.id}`} label={c.note === "required" ? "Reason" : "Note (optional)"}>
              <Textarea id={`dr-note-${r.id}`} className="text-base" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          )}
        </div>
      </Dialog>
    </div>
  );
}
