import { Badge } from "@/frontend/components/ui/badge";
import { SLIP_STATUS_LABEL, SLIP_STATUS_TONE, type Slip } from "@/shared/slips";

export function SlipStatusBadge({ slip }: { slip: Pick<Slip, "status" | "reversedAt"> }) {
  return (
    <span className="inline-flex gap-1">
      <Badge tone={SLIP_STATUS_TONE[slip.status]}>{SLIP_STATUS_LABEL[slip.status]}</Badge>
      {slip.reversedAt && <Badge tone="warning">Reversed</Badge>}
    </span>
  );
}

export function fmtDateTime(ms: number | null): string {
  return ms ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
}
