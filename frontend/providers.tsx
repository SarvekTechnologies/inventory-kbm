"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { MotionConfig } from "motion/react";
import { useState, type ReactNode } from "react";
import { ServiceWorkerRegistration } from "@/frontend/components/layout/service-worker";
import { ToastProvider } from "@/frontend/components/ui/toast";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        retry: 1,
        // Run queries offline too: Firestore answers from its local cache.
        networkMode: "offlineFirst",
      },
      mutations: {
        // Stock-affecting mutations are never retried automatically and never
        // queued while offline ("always" = run now and fail, instead of pausing).
        retry: false,
        networkMode: "always",
      },
    },
  });
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(makeQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      {/* "user" → honour the OS reduced-motion setting for every motion component. */}
      <MotionConfig reducedMotion="user">
        <ToastProvider>{children}</ToastProvider>
        <ServiceWorkerRegistration />
      </MotionConfig>
      <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
    </QueryClientProvider>
  );
}
