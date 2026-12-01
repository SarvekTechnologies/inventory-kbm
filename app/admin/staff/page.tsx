import type { Metadata } from "next";
import { Suspense } from "react";
import { requirePermission } from "@/backend/auth/dal";
import { StaffManager } from "@/frontend/components/staff/staff-manager";
import { Skeleton } from "@/frontend/components/ui/skeleton";

export const metadata: Metadata = { title: "Staff" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Guarded />
    </Suspense>
  );
}

async function Guarded() {
  const user = await requirePermission("staff.manage");
  return <StaffManager currentUid={user.uid} />;
}
