import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { ReturnFromDisplayPage } from "@/frontend/components/display/return-page";

export const metadata: Metadata = { title: "Return stock" };

export default function Page() {
  return (
    <RequirePermission permission="stock.transfer">
      <ReturnFromDisplayPage />
    </RequirePermission>
  );
}
