"use client";

import { useNavBadgeCount, type NavBadgeKind } from "@/frontend/queries/nav-badges";

/**
 * Renders live sidebar badge counters without triggering duplicate queries on the
 * dashboard (where admin_dashboard_summary populates the shared query cache keys).
 */
export function NavBadge({ kind, pathname }: { kind: NavBadgeKind; pathname: string | null }) {
  // On /admin, admin_dashboard_summary populates both badge caches in one RPC.
  // Avoid firing redundant head=true queries while on the dashboard home.
  const onDashboard = pathname === "/admin";
  const count = useNavBadgeCount(kind, pathname !== null && !onDashboard).data;

  if (!count) return null;

  if (kind === "pendingSlips") {
    return (
      <span
        className="tabular rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground"
        aria-label={`${count} awaiting review`}
      >
        {count >= 100 ? "99+" : count}
      </span>
    );
  }

  return (
    <span
      className="tabular rounded-full bg-danger px-1.5 text-xs font-semibold text-white"
      aria-label={`${count} damage reports waiting`}
    >
      {count >= 100 ? "99+" : count}
    </span>
  );
}
