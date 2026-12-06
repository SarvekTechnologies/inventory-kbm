"use client";

import { DamageReportForm } from "@/frontend/components/damage/damage-report-form";
import { DamageReportsList } from "@/frontend/components/damage/damage-reports-page";

/** Staff: report damaged stock, and see what happened to their reports. */
export function StaffDamagePage() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <header>
          <h1 className="text-2xl font-semibold">Report damage</h1>
          <p className="text-muted">Found broken or damaged tiles? Report them here with photos. The admin checks the report; stock changes only when it is approved.</p>
        </header>
        <DamageReportForm area="staff" />
      </section>
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">My damage reports</h2>
        <DamageReportsList area="staff" />
      </section>
    </div>
  );
}
