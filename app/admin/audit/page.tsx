import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { AuditLogPage } from "@/frontend/components/ledger/audit-log-page";

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return (
    <RequirePermission permission="audit.read">
      <AuditLogPage />
    </RequirePermission>
  );
}
