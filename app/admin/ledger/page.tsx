import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { LedgerPage } from "@/frontend/components/ledger/ledger-page";

export const metadata: Metadata = { title: "Stock ledger" };

export default function Page() {
  return (
    <RequirePermission permission="ledger.read">
      <LedgerPage />
    </RequirePermission>
  );
}
