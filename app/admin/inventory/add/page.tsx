import type { Metadata } from "next";
import { AddInventory } from "@/frontend/components/inventory-add/add-inventory";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Add products & stock" };

export default function Page() {
  return (
    <RequirePermission permission="products.manage">
      <AddInventory />
    </RequirePermission>
  );
}
