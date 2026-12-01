import type { Metadata } from "next";
import { ImportWizard } from "@/frontend/components/excel/import-wizard";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Import products" };

export default function Page() {
  return (
    <RequirePermission permission="excel.import">
      <ImportWizard />
    </RequirePermission>
  );
}
