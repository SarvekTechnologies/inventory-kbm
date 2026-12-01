"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";

/** Friendly error screen used by the route error boundaries. Never shows internals. */
export function ErrorView({ error, reset, home = "/" }: { error: Error & { digest?: string }; reset: () => void; home?: string }) {
  useEffect(() => {
    console.error("[ui] route error", error);
  }, [error]);
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  return (
    <div className="flex flex-1 items-center justify-center px-4 py-12">
      <Card className="flex max-w-md flex-col items-center gap-4 p-8 text-center">
        <AlertTriangle className="size-8 text-danger" aria-hidden />
        <div>
          <h1 className="text-lg font-semibold">{offline ? "You're offline" : "Something went wrong"}</h1>
          <p className="mt-1 text-sm text-muted">
            {offline
              ? "This screen needs a connection. The inventory is available offline from the menu."
              : "The page couldn't be shown. Your data is safe — nothing was changed by this error."}
          </p>
          {error.digest && <p className="mt-2 font-mono text-xs text-muted">Reference: {error.digest}</p>}
        </div>
        <div className="flex gap-2">
          <Button onClick={reset}>
            <RefreshCw className="size-4" aria-hidden /> Try again
          </Button>
          <Link href={home} className="inline-flex h-10 items-center rounded-control border border-border px-4 text-sm font-medium hover:bg-surface-muted">
            Go home
          </Link>
        </div>
      </Card>
    </div>
  );
}
