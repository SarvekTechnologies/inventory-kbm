import type { Metadata } from "next";
import { ReportsPage } from "@/frontend/components/dashboard/reports-page";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Reports" };

export default function Page() {
  return (
    <RequirePermission permission="reports.read">
      <ReportsPage />
    </RequirePermission>
  );
}
