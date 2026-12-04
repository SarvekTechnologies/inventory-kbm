import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { DisplayHistoryPage } from "@/frontend/components/display/history-page";

export const metadata: Metadata = { title: "Display history" };

export default function Page() {
  return (
    <RequirePermission permission="ledger.read">
      <DisplayHistoryPage />
    </RequirePermission>
  );
}
