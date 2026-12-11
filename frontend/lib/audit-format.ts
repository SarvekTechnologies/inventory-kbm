import { formatNumber } from "@/shared/catalog";
import type { Json } from "@/shared/database.types";

export const AUDIT_GROUPS: { value: string; label: string }[] = [
  { value: "", label: "Everything (last 5 days)" },
  { value: "slip.", label: "Loading slips" },
  { value: "stock.", label: "Stock changes" },
  { value: "display.", label: "Display area" },
  { value: "damage.", label: "Damage reports" },
  { value: "products.", label: "Products added" },
  { value: "staff.", label: "Staff accounts" },
  { value: "delete.", label: "Permanent deletes" },
];

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  "slip.create": "Created a slip",
  "slip.update": "Edited a slip",
  "slip.submit": "Sent a slip to admin",
  "slip.cancel": "Cancelled a slip",
  "slip.reject": "Rejected a slip",
  "slip.finalize": "Finalized a slip",
  "slip.reverse": "Undid a slip",
  "slips.cleanup": "Cleaned up old slips",
  "stock.receive": "Received stock",
  "stock.adjust": "Corrected a stock count",
  "stock.transfer": "Moved stock between godowns",
  "stock.display": "Updated display mark",
  "display.transfer": "Sent stock to display",
  "display.return": "Returned stock from display",
  "display.migrate": "Migrated display stock",
  "damage.report": "Reported damaged stock",
  "damage.approve": "Approved damage report",
  "damage.reject": "Rejected damage report",
  "damage.cancel": "Withdrew damage report",
  "damage.write_off": "Wrote off damaged stock",
  "damage.repaired": "Marked damaged stock repaired",
  "products.import": "Added products & stock",
  "staff.create": "Created a login",
  "staff.update": "Changed a login",
  "staff.password_reset": "Reset a password",
  "staff.delete": "Deleted a login",
  "delete.product": "Deleted a tile permanently",
  "delete.companies": "Deleted a company permanently",
  "delete.sizes": "Deleted a size permanently",
  "delete.categories": "Deleted a category permanently",
  "delete.godowns": "Deleted a godown permanently",
  "delete.display_location": "Deleted a display location",
  "delete.slip": "Deleted a slip permanently",
  "delete.damage_report": "Deleted a damage report",
  "delete.damage_resolution": "Deleted a damage record",
  "delete.ledger": "Deleted a ledger entry",
  "delete.display_movement": "Deleted a display history entry",
};

export function describeAuditAction(action: string): string {
  return AUDIT_ACTION_LABEL[action] ?? action.replace(/[._]/g, " ");
}

export interface AuditLookups {
  products: Map<string, string>;
  slips: Map<string, string>;
  godowns: Map<string, string>;
  locations: Map<string, string>;
  profiles: Map<string, string>;
}

export function asRecord(v: Json | null): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function numStr(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return formatNumber(v);
  if (typeof v === "string" && v.trim() && !Number.isNaN(Number(v))) return formatNumber(Number(v));
  return null;
}

/** Builds readable context parts for an audit entry from its entity and JSON payload. */
export function formatAuditDetails(
  entry: { action: string; entityType: string; entityId: string | null; changes: Json | null },
  lookups: AuditLookups,
): string[] {
  const c = asRecord(entry.changes);
  const parts: string[] = [];

  // Reference numbers / codes
  const slipNo = typeof c?.slip_no === "string" ? c.slip_no : entry.entityType === "slip" && entry.entityId ? lookups.slips.get(entry.entityId) : null;
  if (slipNo) parts.push(slipNo);

  if (typeof c?.report_no === "string") parts.push(c.report_no);
  if (typeof c?.txn_no === "string") parts.push(c.txn_no);

  const productId = typeof c?.product_id === "string" ? c.product_id : entry.entityType === "product" ? entry.entityId : null;
  const tileCode = typeof c?.tile_code === "string" ? c.tile_code : productId ? lookups.products.get(productId) : null;
  if (tileCode) parts.push(`Tile ${tileCode}`);

  if (typeof c?.name === "string") parts.push(c.name);
  if (typeof c?.label === "string") parts.push(c.label);

  // Staff info
  if (entry.entityType === "profile" && entry.entityId) {
    const staffName = lookups.profiles.get(entry.entityId);
    if (staffName) parts.push(staffName);
  }
  if (typeof c?.login === "string") parts.push(`login: ${c.login}`);
  if (typeof c?.role === "string") parts.push(`role: ${c.role}`);
  if (typeof c?.active === "boolean") parts.push(c.active ? "reactivated" : "deactivated");

  // Godown / display location info
  if (typeof c?.godown_id === "string") {
    parts.push(lookups.godowns.get(c.godown_id) ?? "Godown");
  }
  if (typeof c?.from === "string" || typeof c?.to === "string") {
    const fromName = typeof c.from === "string" ? (lookups.godowns.get(c.from) ?? "godown") : "?";
    const toName = typeof c.to === "string" ? (lookups.godowns.get(c.to) ?? "godown") : "?";
    parts.push(`${fromName} → ${toName}`);
  }
  if (typeof c?.location_id === "string") {
    parts.push(lookups.locations.get(c.location_id) ?? "Display");
  }

  // Quantities & counts
  const qty = numStr(c?.qty);
  if (qty) {
    const unit = typeof c?.unit === "string" ? ` ${c.unit}` : "";
    parts.push(`qty ${qty}${unit}`);
  }
  const before = numStr(c?.before);
  const after = numStr(c?.after);
  if (before && after) parts.push(`${before} → ${after}`);
  else if (after && !qty) parts.push(`after ${after}`);

  if (typeof c?.lines === "number") parts.push(`${c.lines} ${c.lines === 1 ? "line" : "lines"}`);
  if (typeof c?.files === "number" && c.files > 0) parts.push(`${c.files} ${c.files === 1 ? "file" : "files"}`);

  if (entry.action === "products.import" && c) {
    const summary: string[] = [];
    if (typeof c.created === "number" && c.created > 0) summary.push(`${c.created} added`);
    if (typeof c.stock_added === "number" && c.stock_added > 0) summary.push(`${c.stock_added} stock added`);
    if (typeof c.skipped === "number" && c.skipped > 0) summary.push(`${c.skipped} skipped`);
    if (typeof c.errors === "number" && c.errors > 0) summary.push(`${c.errors} errors`);
    if (summary.length) parts.push(summary.join(", "));
  }

  if (entry.action === "slips.cleanup" && c) {
    const deleted = typeof c.deleted_slips === "number" ? c.deleted_slips : 0;
    const stripped = typeof c.files_removed_from_kept_slips === "number" ? c.files_removed_from_kept_slips : 0;
    parts.push(`${deleted} closed slips removed, ${stripped} files removed`);
  }

  if (typeof c?.reason === "string" && c.reason.trim()) parts.push(`"${c.reason.trim()}"`);

  return [...new Set(parts)];
}
