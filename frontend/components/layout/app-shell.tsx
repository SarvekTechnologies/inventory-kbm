import { Boxes } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { getSessionUser } from "@/backend/auth/dal";
import { ROLE_HOME, type Role } from "@/shared/roles";
import { AuthSync } from "@/frontend/components/layout/auth-sync";
import { OfflineBanner } from "@/frontend/components/layout/offline-banner";
import { MobileNav, SideNav } from "@/frontend/components/layout/side-nav";
import { UserMenu } from "@/frontend/components/layout/user-menu";
import { SlipUploadBootstrap } from "@/frontend/components/slips/slip-upload-bootstrap";
import { SlipUploadDock } from "@/frontend/components/slips/slip-upload-panel";

/**
 * Signed-in chrome. The header and navigation render in the static shell;
 * the user menu reads the session and streams in behind Suspense. Pages
 * enforce access themselves via requireRole()/requirePermission().
 */
export function AppShell({ area, children }: { area: Role; children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <MobileNav area={area} />
            <Link
              href={ROLE_HOME[area]}
              className="flex items-center gap-2 rounded-control font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex size-8 items-center justify-center rounded-control bg-primary text-primary-foreground">
                <Boxes className="size-4" aria-hidden />
              </span>
              KBM Inventory
            </Link>
          </div>
          <Suspense fallback={<Skeleton className="h-8 w-28" />}>
            <SessionUserMenu area={area} />
          </Suspense>
        </div>
      </header>
      <OfflineBanner />
      <div className="mx-auto flex w-full max-w-7xl flex-1">
        <SideNav area={area} />
        <main className="flex min-w-0 flex-1 flex-col px-4 py-6 sm:px-6">
          <SlipUploadDock area={area} />
          {children}
        </main>
      </div>
    </div>
  );
}

async function SessionUserMenu({ area }: { area: Role }) {
  const user = await getSessionUser();
  if (!user) return null;
  return (
    <>
      <AuthSync uid={user.uid} />
      <SlipUploadBootstrap uid={user.uid} displayName={user.displayName} area={area} />
      <UserMenu displayName={user.displayName} role={user.role} />
    </>
  );
}
