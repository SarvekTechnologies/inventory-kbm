"use client";

import { AlertTriangle, Building2, Download, Warehouse } from "lucide-react";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { Skeleton } from "@/frontend/components/ui/skeleton";
import { cn } from "@/frontend/lib/cn";
import { isUuid } from "@/shared/catalog";

type ReportView = "godown" | "low-stock" | "company" | "exports";

const LazyGodownReportPanel = dynamic(
  () => import("@/frontend/components/reports/godown-report-panel").then((m) => m.GodownReportPanel),
  { loading: () => <Skeleton className="h-96" />, ssr: false },
);

const LazyLowStockReportPanel = dynamic(
  () => import("@/frontend/components/reports/low-stock-report-panel").then((m) => m.LowStockReportPanel),
  { loading: () => <Skeleton className="h-96" />, ssr: false },
);

const LazyCompanyTable = dynamic(
  () => import("@/frontend/components/dashboard/company-table").then((m) => m.CompanyTable),
  { loading: () => <Skeleton className="h-72" />, ssr: false },
);

const LazyExportsPanel = dynamic(
  () => import("@/frontend/components/reports/exports-panel").then((m) => m.ExportsPanel),
  { loading: () => <Skeleton className="h-80" />, ssr: false },
);

const TABS: { id: ReportView; label: string; icon: typeof Warehouse }[] = [
  { id: "godown", label: "Godown-wise Report", icon: Warehouse },
  { id: "low-stock", label: "Low-Stock Report", icon: AlertTriangle },
  { id: "exports", label: "Excel & CSV Downloads", icon: Download },
  { id: "company", label: "Company Summary", icon: Building2 },
];

function parseView(raw: string | null): ReportView {
  if (raw === "godown" || raw === "low-stock" || raw === "company" || raw === "exports") return raw;
  return "godown";
}

/**
 * Reports & Analytics hub: lazy-loads only the active report panel so switching
 * tabs stays instant and avoids unneeded queries on initial open.
 */
export function ReportsPage() {
  const pathname = usePathname();
  const params = useSearchParams();
  const activeView = parseView(params.get("view"));
  const godownParam = params.get("godown");
  const initialGodownId = useMemo(() => (isUuid(godownParam) ? godownParam : ""), [godownParam]);

  const setView = useCallback(
    (view: ReportView) => {
      const next = new URLSearchParams(params.toString());
      next.set("view", view);
      if (view !== "godown") next.delete("godown");
      window.history.replaceState(null, "", `${pathname}?${next.toString()}`);
    },
    [pathname, params],
  );

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3 border-b border-border/70 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reports &amp; Analytics</h1>
          <p className="text-muted">
            Godown-wise inventory, custom-limit low-stock alerts, company summaries, and full-dataset Excel / CSV downloads.
          </p>
        </div>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Inventory reports">
          {TABS.map((t) => {
            const Icon = t.icon;
            const selected = activeView === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setView(t.id)}
                className={cn(
                  "inline-flex h-10 items-center gap-2 rounded-control border px-3.5 text-sm font-medium transition-colors",
                  "focus-visible:outline-2 focus-visible:outline-ring",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-surface text-muted hover:bg-surface-muted hover:text-foreground",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {t.label}
              </button>
            );
          })}
        </div>
      </header>

      {activeView === "godown" && <LazyGodownReportPanel key={initialGodownId || "all"} initialGodownId={initialGodownId} />}
      {activeView === "low-stock" && <LazyLowStockReportPanel />}
      {activeView === "exports" && <LazyExportsPanel />}
      {activeView === "company" && <LazyCompanyTable />}
    </div>
  );
}
