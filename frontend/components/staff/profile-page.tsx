import { Suspense } from "react";
import { requireUser } from "@/backend/auth/dal";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { ProfileView } from "./profile-view";

/** Server wrapper shared by /admin/profile and /staff/profile. */
export function ProfilePage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-xl" />}>
      <Guarded />
    </Suspense>
  );
}

async function Guarded() {
  const user = await requireUser();
  return <ProfileView user={user} />;
}
