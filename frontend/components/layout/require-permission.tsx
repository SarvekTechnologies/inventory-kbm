import { Suspense, type ReactNode } from "react";
import { requirePermission } from "@/backend/auth/dal";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import type { Permission } from "@/shared/permissions";

/**
 * Server-side gate for a page: verifies the session and permission (via the
 * backend Data Access Layer) before rendering `children`. Streams behind
 * Suspense so the shell renders immediately.
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Gate permission={permission}>{children}</Gate>
    </Suspense>
  );
}

async function Gate({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  await requirePermission(permission);
  return <>{children}</>;
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <Skeleton className="h-12 w-72" />
      <Skeleton className="h-10" />
      <Skeleton className="h-64" />
    </div>
  );
}
