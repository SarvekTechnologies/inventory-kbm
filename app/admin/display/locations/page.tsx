import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { DisplayLocationsPage } from "@/frontend/components/display/locations-page";

export const metadata: Metadata = { title: "Display locations" };

export default function Page() {
  return (
    <RequirePermission permission="masterData.manage">
      <DisplayLocationsPage />
    </RequirePermission>
  );
}
