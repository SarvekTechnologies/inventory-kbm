import type { Metadata } from "next";
import Link from "next/link";
import { DamageReportsList } from "@/frontend/components/damage/damage-reports-page";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Damage reports" };

export default function Page() {
  return (
    <RequirePermission permission="damage.manage">
      <div className="flex flex-col gap-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Damage reports</h1>
            <p className="text-muted">Check what staff reported. Approving moves the damaged quantity out of good stock.</p>
          </div>
          <Link href="/admin/damage/new" className="inline-flex h-12 items-center rounded-control bg-primary px-5 font-medium text-primary-foreground hover:bg-primary-hover">
            Report damage
          </Link>
        </header>
        <DamageReportsList area="admin" />
      </div>
    </RequirePermission>
  );
}
