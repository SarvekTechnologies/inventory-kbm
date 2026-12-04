import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { SlipUpload } from "@/frontend/components/slips/slip-upload";

export const metadata: Metadata = { title: "Upload slip" };

export default function Page() {
  return (
    <RequirePermission permission="slips.create">
      <div className="flex flex-col gap-4">
        <header>
          <h1 className="text-2xl font-semibold">Upload slip</h1>
          <p className="text-muted">Take a photo of a paper slip, or choose a photo or PDF. The admin types in the tiles and finalizes it.</p>
        </header>
        <SlipUpload area="admin" />
      </div>
    </RequirePermission>
  );
}
