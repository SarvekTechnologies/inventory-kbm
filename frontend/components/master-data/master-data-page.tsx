import { Suspense } from "react";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { requirePermission } from "@/backend/auth/dal";
import type { MasterType } from "@/shared/master-data";
import { MasterDataManager } from "@/frontend/components/master-data/master-data-manager";

/** Server wrapper: verifies masterData.manage before rendering the screen. */
export function MasterDataPage({ type }: { type: MasterType }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Guarded type={type} />
    </Suspense>
  );
}

async function Guarded({ type }: { type: MasterType }) {
  await requirePermission("masterData.manage");
  return <MasterDataManager type={type} />;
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
