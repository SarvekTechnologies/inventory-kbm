import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { AdminSlips } from "@/frontend/components/slips/slip-lists";

export const metadata: Metadata = { title: "Loading slips" };

export default function Page() {
  return (
    <RequirePermission permission="slips.readAll">
      <AdminSlips />
    </RequirePermission>
  );
}
