import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Spinner } from "@/frontend/components/ui/spinner";
import { getSessionUser } from "@/backend/auth/dal";
import { ROLE_HOME } from "@/shared/roles";

/** Entry point: send the visitor to their area, or to sign in. */
export default function RootPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-6 text-muted" />
        </div>
      }
    >
      <RootRedirect />
    </Suspense>
  );
}

async function RootRedirect(): Promise<never> {
  const user = await getSessionUser();
  redirect(user ? ROLE_HOME[user.role] : "/login");
}
