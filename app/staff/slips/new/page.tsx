import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { SlipEditor } from "@/frontend/components/slips/slip-editor";

export const metadata: Metadata = { title: "New loading slip" };

export default function Page() {
  return (
    <RequirePermission permission="slips.create">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            New loading slip
          </h1>
          <p className="text-sm text-muted">
            Add products, then save as draft or submit for approval. Stock
            changes only when an administrator finalizes the slip.
          </p>
        </div>
        <SlipEditor mode="admin" />
      </div>
    </RequirePermission>
  );
}
