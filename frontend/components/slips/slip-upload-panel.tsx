"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  ExternalLink,
  FileText,
  LogIn,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { fmtDateTime } from "@/frontend/components/slips/slip-status-badge";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { cn } from "@/frontend/lib/cn";
import { slipUploadDb, type LocalSlipUploadRecord } from "@/frontend/lib/slip-upload-db";
import { slipUploadManager, type UploadManagerSnapshot } from "@/frontend/lib/slip-upload-manager";
import {
  formatFileBytes,
  MAX_UPLOAD_RETRY_ATTEMPTS,
  resolveUploadDisplayState,
  UPLOAD_DISPLAY_META,
} from "@/shared/slip-uploads";

const SERVER_SNAPSHOT: UploadManagerSnapshot = {
  staffId: null,
  online: true,
  items: [],
};

function useUploadSnapshot(): UploadManagerSnapshot {
  return useSyncExternalStore(
    slipUploadManager.subscribe,
    slipUploadManager.getSnapshot,
    () => SERVER_SNAPSHOT,
  );
}

/**
 * Persistent upload panel visible throughout the staff and admin dashboard.
 * Shows live upload progress, offline waiting, pause/resume, backoff retries,
 * errors, attention prompts, and server-confirmed completions across page navigations.
 */
export function SlipUploadDock({ area }: { area: "admin" | "staff" }) {
  const { items, online, staffId } = useUploadSnapshot();
  const [collapsed, setCollapsed] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [nowTick, setNowTick] = useState(0);

  useEffect(() => {
    if (!staffId) {
      void slipUploadManager.ensureInitializedFromClientSession(area);
    }
  }, [area, staffId]);

  const hasRetryCountdown = items.some((i) => i.status === "QUEUED" && i.nextRetryAt !== null);
  useEffect(() => {
    if (!hasRetryCountdown) return;
    const sync = () => setNowTick(Date.now());
    const immediate = setTimeout(sync, 0);
    const timer = setInterval(sync, 1000);
    return () => {
      clearTimeout(immediate);
      clearInterval(timer);
    };
  }, [hasRetryCountdown]);

  if (items.length === 0) return null;

  const activeOrPending = items.filter((i) => i.status !== "COMPLETED");
  const completed = items.filter((i) => i.status === "COMPLETED");
  const visibleCompleted = showCompleted ? completed : activeOrPending.length === 0 ? completed.slice(0, 2) : [];

  const attentionCount = activeOrPending.filter((i) => i.status === "FAILED" || i.status === "NEEDS_ATTENTION").length;
  const uploadingCount = activeOrPending.filter((i) => i.status !== "PAUSED" && i.status !== "FAILED" && i.status !== "NEEDS_ATTENTION").length;

  return (
    <section
      aria-label="Slip upload queue"
      className="mb-5"
      data-testid="slip-upload-panel"
    >
      <Card className="overflow-hidden border-primary/25 bg-surface shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-surface-muted/40 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <UploadCloud className="size-4 text-primary" aria-hidden />
            <h2 className="text-sm font-semibold text-foreground">
              Slip upload status
            </h2>
            {uploadingCount > 0 && (
              <Badge tone={online ? "info" : "warning"}>
                {online ? `${uploadingCount} active` : "Waiting for internet"}
              </Badge>
            )}
            {attentionCount > 0 && (
              <Badge tone="danger">{attentionCount} need attention</Badge>
            )}
            {completed.length > 0 && (
              <Badge tone="success">{completed.length} uploaded</Badge>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {completed.length > 0 && (
              <>
                {activeOrPending.length > 0 || completed.length > 2 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowCompleted((v) => !v)}
                  >
                    {showCompleted ? "Hide uploaded" : `Show uploaded (${completed.length})`}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void slipUploadManager.clearCompleted()}
                >
                  Clear uploaded
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand upload status panel" : "Collapse upload status panel"}
              onClick={() => setCollapsed((c) => !c)}
            >
              {collapsed ? <ChevronDown className="size-4" aria-hidden /> : <ChevronUp className="size-4" aria-hidden />}
              {collapsed ? "Show" : "Hide"}
            </Button>
          </div>
        </div>

        {!collapsed && (
          <ul className="divide-y divide-border/70">
            {activeOrPending.map((item) => (
              <UploadQueueRow key={item.slipId} item={item} online={online} nowTick={nowTick} area={area} />
            ))}
            {visibleCompleted.map((item) => (
              <UploadQueueRow key={item.slipId} item={item} online={online} nowTick={nowTick} area={area} />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

function LocalPreviewThumb({ item }: { item: LocalSlipUploadRecord }) {
  const first = item.files[0];
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const canShowThumb = Boolean(first && first.fileType === "image" && item.status !== "COMPLETED");

  useEffect(() => {
    if (!canShowThumb || !first) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void (async () => {
      const blob =
        (await slipUploadDb.getBlob(item.slipId, first.fileIndex, "preview")) ??
        (await slipUploadDb.getBlob(item.slipId, first.fileIndex, "original"));
      if (!blob || cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setThumbUrl(objectUrl);
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [canShowThumb, item.slipId, first]);

  if (canShowThumb && thumbUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- local IndexedDB preview blob URL
      <img
        src={thumbUrl}
        alt=""
        className="size-12 shrink-0 rounded-control border border-border bg-surface-muted object-cover"
      />
    );
  }

  return (
    <span className="flex size-12 shrink-0 items-center justify-center rounded-control border border-border bg-surface-muted text-muted">
      {first?.fileType === "pdf" ? (
        <FileText className="size-5 text-primary" aria-hidden />
      ) : (
        <UploadCloud className="size-5" aria-hidden />
      )}
    </span>
  );
}

function UploadQueueRow({
  item,
  online,
  nowTick,
  area,
}: {
  item: LocalSlipUploadRecord;
  online: boolean;
  nowTick: number;
  area: "admin" | "staff";
}) {
  const displayState = resolveUploadDisplayState({
    status: item.status,
    online,
    nextRetryAt: item.nextRetryAt,
    retryCount: item.retryCount,
  });
  const meta = UPLOAD_DISPLAY_META[displayState];
  const firstFile = item.files[0];
  const primaryName = firstFile?.originalName ?? "Loading slip";
  const extraCount = item.files.length - 1;
  const retrySec =
    displayState === "RETRYING" && item.nextRetryAt && nowTick > 0
      ? Math.max(1, Math.ceil((item.nextRetryAt - nowTick) / 1000))
      : null;

  const statusText =
    displayState === "RETRYING"
      ? `Retrying (${Math.min(item.retryCount, MAX_UPLOAD_RETRY_ATTEMPTS)}/${MAX_UPLOAD_RETRY_ATTEMPTS})${retrySec ? ` in ${retrySec}s` : ""}`
      : meta.label;

  const detailMessage =
    item.needsAttentionReason ??
    (displayState === "WAITING_FOR_INTERNET"
      ? "Saved locally on this device. Upload will resume automatically when internet returns."
      : item.lastError);

  const stageLabel =
    item.status === "STORED"
      ? "Verifying storage…"
      : item.status === "REGISTERED"
        ? "Registering slip…"
        : null;

  const targetHref = `/${item.area || area}/slips/${item.slipId}`;
  const loginHref = typeof window !== "undefined" ? `/login?next=${encodeURIComponent(window.location.pathname)}` : "/login";

  return (
    <li className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <LocalPreviewThumb item={item} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="max-w-full truncate font-medium text-foreground">
              {primaryName}
              {extraCount > 0 ? ` (+${extraCount} more)` : ""}
            </span>
            <Badge tone={meta.tone}>
              {displayState === "WAITING_FOR_INTERNET" && <CloudOff className="size-3" aria-hidden />}
              {displayState === "COMPLETED" && <CheckCircle2 className="size-3" aria-hidden />}
              {(displayState === "FAILED" || displayState === "NEEDS_ATTENTION") && (
                <AlertTriangle className="size-3" aria-hidden />
              )}
              {statusText}
            </Badge>
            {item.serverSlipNo && (
              <span className="rounded bg-surface-muted px-2 py-0.5 text-xs font-semibold text-foreground tabular-nums">
                {item.serverSlipNo}
              </span>
            )}
          </div>

          <p className="mt-0.5 text-xs text-muted tabular-nums">
            <span>{item.staffName || "Staff"}</span>
            {" · "}
            <span>{fmtDateTime(new Date(item.createdAt).toISOString(), true)}</span>
            {" · "}
            <span>
              {formatFileBytes(item.uploadedBytes)} / {formatFileBytes(item.totalBytes)}
            </span>
            {item.customerName ? ` · ${item.customerName}` : ""}
            {item.vehicleNo ? ` · ${item.vehicleNo}` : ""}
          </p>

          {item.status !== "COMPLETED" && (
            <div className="mt-2 flex items-center gap-2.5">
              <div
                className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={item.progressPct}
                aria-label={`Upload progress for ${primaryName}`}
              >
                <div
                  className={cn(
                    "h-full transition-all duration-200",
                    displayState === "FAILED" || displayState === "NEEDS_ATTENTION"
                      ? "bg-danger"
                      : displayState === "PAUSED"
                        ? "bg-muted"
                        : displayState === "WAITING_FOR_INTERNET" || displayState === "RETRYING"
                          ? "bg-warning"
                          : "bg-primary",
                  )}
                  style={{ width: `${item.progressPct}%` }}
                />
              </div>
              <span className="w-11 text-right text-xs font-semibold text-foreground tabular-nums">
                {item.progressPct}%
              </span>
            </div>
          )}

          {stageLabel && displayState === "UPLOADING" && (
            <p className="mt-1 text-xs text-primary">{stageLabel}</p>
          )}

          {detailMessage && item.status !== "COMPLETED" && (
            <p
              className={cn(
                "mt-1 text-xs",
                displayState === "FAILED" || displayState === "NEEDS_ATTENTION" ? "text-danger" : "text-warning",
              )}
            >
              {detailMessage}
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {(displayState === "UPLOADING" || displayState === "RETRYING" || displayState === "WAITING_FOR_INTERNET") && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void slipUploadManager.pause(item.slipId)}
            aria-label={`Pause upload ${primaryName}`}
          >
            <Pause className="size-3.5" aria-hidden /> Pause
          </Button>
        )}

        {displayState === "PAUSED" && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => void slipUploadManager.resume(item.slipId)}
            aria-label={`Resume upload ${primaryName}`}
          >
            <Play className="size-3.5" aria-hidden /> Resume
          </Button>
        )}

        {(displayState === "FAILED" || (displayState === "NEEDS_ATTENTION" && item.errorCode !== "DUPLICATE_SLIP" && item.errorCode !== "AUTH_EXPIRED")) && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => void slipUploadManager.retry(item.slipId)}
            aria-label={`Retry upload ${primaryName}`}
          >
            <RefreshCw className="size-3.5" aria-hidden /> Retry
          </Button>
        )}

        {displayState === "NEEDS_ATTENTION" && item.errorCode === "AUTH_EXPIRED" && (
          <>
            <Link
              href={loginHref}
              className="inline-flex h-9 items-center gap-1.5 rounded-control bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <LogIn className="size-3.5" aria-hidden /> Sign in again
            </Link>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void slipUploadManager.retry(item.slipId)}
            >
              <RefreshCw className="size-3.5" aria-hidden /> Retry
            </Button>
          </>
        )}

        {displayState === "NEEDS_ATTENTION" && item.errorCode === "DUPLICATE_SLIP" && (
          <>
            {item.duplicateSlipId && (
              <Link
                href={`/${item.area || area}/slips/${item.duplicateSlipId}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-muted"
              >
                <ExternalLink className="size-3.5" aria-hidden /> View {item.duplicateSlipNo ?? "existing"}
              </Link>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => void slipUploadManager.retry(item.slipId, { allowDuplicate: true })}
            >
              Upload anyway
            </Button>
          </>
        )}

        {displayState === "COMPLETED" && (
          <>
            <Link
              href={targetHref}
              className="inline-flex h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-3 text-sm font-medium text-primary hover:bg-surface-muted"
            >
              <ExternalLink className="size-3.5" aria-hidden /> Open slip
            </Link>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Dismiss ${item.serverSlipNo ?? primaryName}`}
              onClick={() => void slipUploadManager.dismiss(item.slipId)}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </>
        )}

        {(displayState === "PAUSED" || displayState === "FAILED" || displayState === "NEEDS_ATTENTION") && (
          <Button
            size="sm"
            variant="ghost"
            className="text-danger"
            aria-label={`Remove ${primaryName}`}
            onClick={() => void slipUploadManager.cancel(item.slipId)}
          >
            <Trash2 className="size-3.5" aria-hidden /> Remove
          </Button>
        )}
      </div>
    </li>
  );
}
