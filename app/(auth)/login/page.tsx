import { Boxes } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { FadeIn } from "@/frontend/components/ui/motion";
import { LoginForm } from "@/frontend/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <FadeIn className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <span className="flex size-12 items-center justify-center rounded-card bg-primary text-primary-foreground">
            <Boxes className="size-6" aria-hidden />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">KBM Inventory</h1>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
            <CardDescription>Use the account given to you by your administrator.</CardDescription>
          </CardHeader>
          <CardContent>
            {/* useSearchParams needs a Suspense boundary under Cache Components. */}
            <Suspense fallback={<LoginFormSkeleton />}>
              <LoginForm />
            </Suspense>
          </CardContent>
        </Card>
      </FadeIn>
    </main>
  );
}

function LoginFormSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden>
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
      <Skeleton className="mt-2 h-12" />
    </div>
  );
}
