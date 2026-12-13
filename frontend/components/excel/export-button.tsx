"use client";

import { Download, FileSpreadsheet } from "lucide-react";
import { useState } from "react";
import { Button, type ButtonProps } from "@/frontend/components/ui/button";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { exportInventory, exportSizeGodownReport } from "@/frontend/lib/export-inventory";
import { exportCompanyWiseReport, exportSizeWiseReport, type ReportExportFormat } from "@/frontend/lib/export-reports";
import { formatNumber, type ProductFilters } from "@/shared/catalog";

/** Downloads the inventory (optionally filtered) as an Excel file. */
export function ExportButton({ filters, children, ...props }: { filters?: Partial<ProductFilters> } & Omit<ButtonProps, "onClick">) {
  const [progress, setProgress] = useState<number | null>(null);
  const toast = useToast();
  const online = useOnlineStatus();

  async function run() {
    setProgress(0);
    try {
      const n = await exportInventory(filters, setProgress);
      toast.success(`Downloaded ${n} tiles.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <Button variant="outline" size="lg" onClick={run} loading={progress !== null} disabled={!online} {...props}>
      {progress === null && <Download className="size-5" aria-hidden />}
      {progress !== null && progress > 0 ? `${progress} rows…` : children}
    </Button>
  );
}

/** Downloads a simple Godown Name + Box + Tile Code Excel for the active filters & selected size(s). */
export function SizeExportButton({
  filters,
  sizeIds,
  sizeLabels,
  companyId,
  godownName,
  includeZero,
  children,
  ...props
}: {
  filters?: Partial<ProductFilters>;
  sizeIds?: string[];
  sizeLabels?: string[];
  companyId?: string;
  godownName?: string;
  includeZero?: boolean;
} & Omit<ButtonProps, "onClick">) {
  const [progress, setProgress] = useState<number | null>(null);
  const toast = useToast();
  const online = useOnlineStatus();

  async function run() {
    setProgress(0);
    try {
      const n = await exportSizeGodownReport(
        {
          ...filters,
          ...(sizeIds !== undefined ? { sizeIds } : {}),
          ...(companyId !== undefined ? { companyId } : {}),
          sizeLabels,
          godownName,
          includeZero,
        },
        setProgress,
      );
      if (n === 0) toast.info("No matching stock found for these filters.");
      else toast.success(`Downloaded ${formatNumber(n)} ${n === 1 ? "row" : "rows"} (Godown, Box, Tile Code).`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <Button variant="primary" size="lg" onClick={run} loading={progress !== null} disabled={!online} {...props}>
      {progress === null && <Download className="size-5" aria-hidden />}
      {progress !== null && progress > 0 ? `${formatNumber(progress)} rows…` : children}
    </Button>
  );
}

/** Downloads the full filtered inventory dataset as detailed Excel (.xlsx) or CSV. */
export function FilteredInventoryExportButtons({
  filters,
  godownName,
}: {
  filters: Partial<ProductFilters>;
  godownName?: string;
}) {
  const [job, setJob] = useState<{ format: ReportExportFormat; rows: number } | null>(null);
  const toast = useToast();
  const online = useOnlineStatus();

  async function run(format: ReportExportFormat) {
    setJob({ format, rows: 0 });
    try {
      const hasSizes = (filters.sizeIds?.length ?? 0) > 0;
      const fn = hasSizes ? exportSizeWiseReport : exportCompanyWiseReport;
      const count = await fn(filters, format, (rows) => setJob({ format, rows }), { godownName });
      if (count === 0) toast.info("No matching records found for these filters.");
      else toast.success(`Downloaded ${formatNumber(count)} filtered rows as ${format.toUpperCase()}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setJob(null);
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="md"
        disabled={!online || job !== null}
        loading={job?.format === "xlsx"}
        onClick={() => void run("xlsx")}
      >
        <FileSpreadsheet className="size-4" aria-hidden />
        {job?.format === "xlsx" && job.rows > 0 ? `${formatNumber(job.rows)} rows…` : "Excel (.xlsx)"}
      </Button>
      <Button
        variant="outline"
        size="md"
        disabled={!online || job !== null}
        loading={job?.format === "csv"}
        onClick={() => void run("csv")}
      >
        <Download className="size-4" aria-hidden />
        {job?.format === "csv" && job.rows > 0 ? `${formatNumber(job.rows)} rows…` : "CSV"}
      </Button>
    </>
  );
}
