import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { SlipEditor } from "@/frontend/components/slips/slip-editor";

export const metadata: Metadata = { title: "Create slip" };

export default function Page() {
  return (
    <RequirePermission permission="slips.create">
      <div className="flex flex-col gap-4">
        <header>
          <h1 className="text-2xl font-semibold">Create slip</h1>
          <p className="text-muted">Add the tiles being loaded. Stock is taken out only when the admin finalizes the slip.</p>
        </header>
        <SlipEditor area="admin" />
      </div>
    </RequirePermission>
  );
}
