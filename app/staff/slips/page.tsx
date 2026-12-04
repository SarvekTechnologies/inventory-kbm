import type { Metadata } from "next";
import { RequirePermission } from "@/frontend/components/layout/require-permission";
import { MySlips } from "@/frontend/components/slips/slip-lists";

export const metadata: Metadata = { title: "My slips" };

export default function Page() {
  return (
    <RequirePermission permission="slips.readOwn">
      <MySlips />
    </RequirePermission>
  );
}
