import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { DisplayStockPage } from "@/frontend/components/display/display-stock-page";

export const metadata: Metadata = { title: "Display stock" };

export default function Page() {
  return (
    <RequirePermission permission="stock.transfer">
      <DisplayStockPage />
    </RequirePermission>
  );
}
