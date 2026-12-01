import type { Metadata } from "next";
import { Suspense } from "react";
import { requirePermission } from "@/backend/auth/dal";
import { MySlips } from "@/frontend/components/slips/slip-lists";
import { Skeleton } from "@/frontend/components/ui/skeleton";

export const metadata: Metadata = { title: "My loading slips" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Guarded />
    </Suspense>
  );
}

async function Guarded() {
  const user = await requirePermission("slips.readOwn");
  return <MySlips uid={user.uid} />;
}