import type { HTMLAttributes } from "react";
import { cn } from "@/frontend/lib/cn";

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-control bg-surface-muted", className)}
      {...props}
    />
  );
}
