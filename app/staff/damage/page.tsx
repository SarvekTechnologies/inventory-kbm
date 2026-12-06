import type { Metadata } from "next";
import { StaffDamagePage } from "@/frontend/components/damage/staff-damage-page";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Report damage" };

export default function Page() {
  return (
    <RequirePermission permission="damage.report">
      <StaffDamagePage />
    </RequirePermission>
  );
}
