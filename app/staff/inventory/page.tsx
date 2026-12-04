import type { Metadata } from "next";
import { CompanyInventory } from "@/frontend/components/inventory/company-inventory";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Inventory" };

export default function Page() {
  return (
    <RequirePermission permission="inventory.read">
      <CompanyInventory area="staff" />
    </RequirePermission>
  );
}
