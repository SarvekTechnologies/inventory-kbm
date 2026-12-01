import { ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { FadeIn } from "@/frontend/components/ui/motion";
import { ROLE_LABEL, type SessionUser } from "@/shared/roles";

/** Area landing used until the real dashboards arrive (Phase 11/12 admin, Phase 7+ staff). */
export function SignedInHome({ user }: { user: SessionUser }) {
  return (
    <FadeIn className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {user.displayName}</h1>
        <p className="text-muted">Signed in as {ROLE_LABEL[user.role].toLowerCase()}.</p>
      </div>
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-success" aria-hidden /> Session verified
          </CardTitle>
          <CardDescription>Your server session was verified for this page.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Email</dt>
            <dd className="truncate">{user.email ?? "—"}</dd>
            <dt className="text-muted">Role</dt>
            <dd>{ROLE_LABEL[user.role]}</dd>
          </dl>
        </CardContent>
      </Card>
    </FadeIn>
  );
}

export function SignedInHomeSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-36 max-w-lg" />
    </div>
  );
}
