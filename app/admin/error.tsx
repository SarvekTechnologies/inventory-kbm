"use client";

import { ErrorView } from "@/frontend/components/layout/error-view";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView error={error} reset={reset} home="/admin" />;
}