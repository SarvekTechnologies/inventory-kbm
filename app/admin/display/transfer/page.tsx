import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { TransferToDisplayPage } from "@/frontend/components/display/transfer-page";

export const metadata: Metadata = { title: "Transfer to display" };

export default function Page() {
  return (
    <RequirePermission permission="stock.transfer">
      <TransferToDisplayPage />
    </RequirePermission>
  );
}
