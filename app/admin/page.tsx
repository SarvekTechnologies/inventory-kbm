import type { Metadata } from "next";
import { AdminDashboard } from "@/frontend/components/dashboard/admin-dashboard";
import { RequirePermission } from "@/frontend/components/layout/require-permission";

export const metadata: Metadata = { title: "Dashboard" };

export default function AdminHomePage() {
  return (
    <RequirePermission permission="reports.read">
      <AdminDashboard />
    </RequirePermission>
  );
}
