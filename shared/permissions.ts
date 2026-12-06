import type { Role } from "@/shared/roles";

/**
 * Single source of truth for WHO may do WHAT on the server.
 * Shared with the client only to hide controls — the server always re-checks.
 *
 * Supabase Row Level Security and database functions enforce the same rules;
 * every write to business data happens server-side through `withAuth()`.
 */
export const PERMISSIONS = {
  // Inventory & master data
  "inventory.read": ["admin", "staff"],
  "products.manage": ["admin"],
  "masterData.manage": ["admin"], // companies, categories, sizes, godowns, batches

  // Stock
  "stock.receive": ["admin"], // opening stock / stock added
  "stock.adjust": ["admin"],
  "stock.transfer": ["admin"],
  "ledger.read": ["admin"],
  "damage.report": ["admin", "staff"],
  "damage.manage": ["admin"],

  // Loading slips
  "slips.create": ["admin", "staff"],
  "slips.readOwn": ["admin", "staff"],
  "slips.readAll": ["admin"],
  "slips.finalize": ["admin"],
  "slips.reject": ["admin"],
  "slips.reverse": ["admin"],

  // Administration
  "staff.manage": ["admin"],
  "reports.read": ["admin"],
  "excel.import": ["admin"],
  "excel.export": ["admin"],
  "settings.manage": ["admin"],
  "audit.read": ["admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
