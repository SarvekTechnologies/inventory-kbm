import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { StockOperationPage } from "@/frontend/components/stock-ops/stock-operation-page";

export const metadata: Metadata = { title: "Stock adjustments" };

export default function Page() {
  return (
    <RequirePermission permission="stock.adjust">
      <StockOperationPage mode="adjustment" />
    </RequirePermission>
  );
}
