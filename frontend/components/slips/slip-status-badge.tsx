import { Badge } from "@/frontend/components/ui/badge";
import { SLIP_STATUS_LABEL, SLIP_STATUS_TONE, type SlipStatus } from "@/shared/slips";

export function SlipStatusBadge({ status }: { status: SlipStatus }) {
  return <Badge tone={SLIP_STATUS_TONE[status]}>{SLIP_STATUS_LABEL[status]}</Badge>;
}

/** Formats an ISO timestamp in Indian Standard Time (IST). */
export function fmtDateTime(iso: string | null, withSeconds = false): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: true,
  });
}

/** Current YYYY-MM-DD calendar date in Indian Standard Time (IST). */
export function todayISTDate(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** Shifts a YYYY-MM-DD date string by `deltaDays` cleanly in UTC calendar math. */
export function shiftISTDate(yyyyMmDd: string, deltaDays: number): string {
  const ms = Date.parse(`${yyyyMmDd}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
