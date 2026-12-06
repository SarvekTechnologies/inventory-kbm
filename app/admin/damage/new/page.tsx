import type { Metadata } from "next";
import { DamageReportForm } from "@/frontend/components/damage/damage-report-form";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Report damage" };

export default function Page() {
  return (
    <RequirePermission permission="damage.manage">
      <div className="flex flex-col gap-4">
        <header>
          <h1 className="text-2xl font-semibold">Report damage</h1>
          <p className="text-muted">Record damaged stock in a godown, with photos.</p>
        </header>
        <DamageReportForm area="admin" />
      </div>
    </RequirePermission>
  );
}
