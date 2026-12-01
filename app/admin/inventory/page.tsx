import type { Metadata } from "next";
import { InventoryBrowser } from "@/frontend/components/inventory/inventory-browser";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Inventory" };

export default function Page() {
  return (
    <RequirePermission permission="inventory.read">
      <InventoryBrowser area="admin" onOpenProduct="page" />
    </RequirePermission>
  );
}
