import { Badge } from "@/frontend/components/ui/badge";
import { SLIP_STATUS_LABEL, SLIP_STATUS_TONE, type SlipStatus } from "@/shared/slips";

export function SlipStatusBadge({ status }: { status: SlipStatus }) {
  return <Badge tone={SLIP_STATUS_TONE[status]}>{SLIP_STATUS_LABEL[status]}</Badge>;
}

export function fmtDateTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}
