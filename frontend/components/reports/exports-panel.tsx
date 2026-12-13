"use client";

import { Download, FileSpreadsheet, Search, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { SizeExportButton } from "@/frontend/components/excel/export-button";
import { SizePicker } from "@/frontend/components/inventory/size-picker";
import { Button } from "@/frontend/components/ui/button";
import { Card } from "@/frontend/components/ui/card";
import { Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import {
  exportCompanyWiseReport,
  exportGodownWiseReport,
  exportSizeWiseReport,
  type ReportExportFormat,
} from "@/frontend/lib/export-reports";
import { useMasterList } from "@/frontend/queries/master-data";
import { EMPTY_GODOWN_REPORT_FILTERS } from "@/frontend/queries/reports";
import { EMPTY_PRODUCT_FILTERS, formatNumber, type ProductFilters } from "@/shared/catalog";
import { SETUP_LABEL } from "@/shared/units";

type ActiveJob = { id: string; format: ReportExportFormat; rows: number } | null;

function parseOptNum(raw: string): number | null {
  if (!raw.trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function ExportsPanel() {
  const toast = useToast();
  const online = useOnlineStatus();
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const sizes = (useMasterList("sizes").data ?? []).filter((s) => s.status === "active");
  const godowns = (useMasterList("godowns").data ?? []).filter((g) => g.status === "active");

  const [companyId, setCompanyId] = useState("");
  const [godownId, setGodownId] = useState("");
  const [sizeIds, setSizeIds] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [unit, setUnit] = useState<ProductFilters["unit"]>("");
  const [stockState, setStockState] = useState<ProductFilters["stockState"]>("");
  const [lowOnly, setLowOnly] = useState(false);
  const [maxBoxesText, setMaxBoxesText] = useState("");
  const [minQtyText, setMinQtyText] = useState("");
  const [maxQtyText, setMaxQtyText] = useState("");
  const [job, setJob] = useState<ActiveJob>(null);

  const pickedLabels = useMemo(
    () => sizes.filter((s) => sizeIds.includes(s.id)).map((s) => s.label),
    [sizes, sizeIds],
  );
  const godownName = useMemo(
    () => godowns.find((g) => g.id === godownId)?.name,
    [godowns, godownId],
  );

  const maxBoxes = useMemo(() => parseOptNum(maxBoxesText), [maxBoxesText]);
  const minQty = useMemo(() => parseOptNum(minQtyText), [minQtyText]);
  const maxQty = useMemo(() => parseOptNum(maxQtyText), [maxQtyText]);

  const productFilters = useMemo<ProductFilters>(
    () => ({
      ...EMPTY_PRODUCT_FILTERS,
      companyId,
      godownId,
      sizeIds,
      q,
      unit,
      lowOnly,
      maxBoxes,
      minQty,
      maxQty,
      stockState,
    }),
    [companyId, godownId, sizeIds, q, unit, lowOnly, maxBoxes, minQty, maxQty, stockState],
  );

  const runExport = useCallback(
    async (kind: "company" | "size" | "godown" | "complete", format: ReportExportFormat) => {
      setJob({ id: kind, format, rows: 0 });
      try {
        const onProgress = (rows: number) => setJob({ id: kind, format, rows });
        let count = 0;
        if (kind === "company") {
          count = await exportCompanyWiseReport(productFilters, format, onProgress, { godownName });
        } else if (kind === "size") {
          count = await exportSizeWiseReport(productFilters, format, onProgress, { godownName });
        } else {
          count = await exportGodownWiseReport(
            {
              ...EMPTY_GODOWN_REPORT_FILTERS,
              companyId,
              godownId,
              sizeIds,
              q,
              unit,
              lowOnly,
              maxBoxes,
              minQty,
              maxQty,
              stockState,
            },
            format,
            kind,
            onProgress,
          );
        }
        if (count === 0) toast.info("No matching records found for the selected filters.");
        else toast.success(`Downloaded ${formatNumber(count)} rows as ${format.toUpperCase()}.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Export failed.");
      } finally {
        setJob(null);
      }
    },
    [productFilters, godownName, companyId, godownId, sizeIds, q, unit, lowOnly, maxBoxes, minQty, maxQty, stockState, toast],
  );

  const hasFilters = Boolean(
    companyId ||
      godownId ||
      sizeIds.length ||
      q.trim() ||
      unit ||
      stockState ||
      lowOnly ||
      maxBoxesText.trim() ||
      minQtyText.trim() ||
      maxQtyText.trim(),
  );

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Export Filters</h2>
            <p className="text-sm text-muted">
              Select filters below — every download fetches the complete matching dataset from the database (not just one page).
            </p>
          </div>
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setCompanyId("");
                setGodownId("");
                setSizeIds([]);
                setQ("");
                setUnit("");
                setStockState("");
                setLowOnly(false);
                setMaxBoxesText("");
                setMinQtyText("");
                setMaxQtyText("");
              }}
            >
              <X className="size-4" aria-hidden /> Clear filters
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              aria-label="Search tile, company, size, or godown"
              className="h-11 pl-9 text-sm"
              placeholder="Search tile code, company, size..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Select aria-label="Company filter" className="h-11 text-sm" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Godown filter" className="h-11 text-sm" value={godownId} onChange={(e) => setGodownId(e.target.value)}>
            <option value="">All godowns</option>
            {godowns.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
          <SizePicker sizes={sizes} value={sizeIds} onChange={setSizeIds} />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Select
            aria-label="Unit filter"
            className="h-10 text-sm"
            value={unit}
            onChange={(e) => setUnit(e.target.value as ProductFilters["unit"])}
          >
            <option value="">All units</option>
            {(["box_piece", "box", "piece", "bag"] as const).map((u) => (
              <option key={u} value={u}>
                {SETUP_LABEL[u]}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Stock availability filter"
            className="h-10 text-sm"
            value={stockState}
            onChange={(e) => setStockState(e.target.value as ProductFilters["stockState"])}
          >
            <option value="">Any quantity</option>
            <option value="in_stock">In stock (&gt; 0)</option>
            <option value="out_of_stock">Out of stock (0)</option>
          </Select>
          <Input
            id="exp-max-boxes"
            aria-label="Max boxes"
            type="number"
            min={0}
            className="h-10 text-sm"
            placeholder="Max boxes (≤)"
            value={maxBoxesText}
            onChange={(e) => setMaxBoxesText(e.target.value)}
          />
          <Input
            aria-label="Min available quantity"
            type="number"
            min={0}
            className="h-10 text-sm"
            placeholder="Min qty"
            value={minQtyText}
            onChange={(e) => setMinQtyText(e.target.value)}
          />
          <Input
            aria-label="Max available quantity"
            type="number"
            min={0}
            className="h-10 text-sm"
            placeholder="Max qty"
            value={maxQtyText}
            onChange={(e) => setMaxQtyText(e.target.value)}
          />
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-control border border-border px-3 text-sm">
            <input type="checkbox" className="size-4" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            Low-stock only
          </label>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <ExportReportCard
          title="A. Company-wise Report"
          description="Company name, product / tile code, size, total boxes, total available quantity, plus a Company Totals summary sheet."
          activeJob={job?.id === "company" ? job : null}
          disabled={!online || job !== null}
          onDownload={(fmt) => void runExport("company", fmt)}
        />
        <ExportReportCard
          title="B. Size-wise Report"
          description="Tile size, company name, product details, total boxes, total quantity, plus a Size Totals summary sheet."
          activeJob={job?.id === "size" ? job : null}
          disabled={!online || job !== null}
          onDownload={(fmt) => void runExport("size", fmt)}
        />
        <ExportReportCard
          title="C. Godown-wise Report"
          description="Godown name, company name, product name / tile code, size, total boxes, total quantity, plus Godown Totals."
          activeJob={job?.id === "godown" ? job : null}
          disabled={!online || job !== null}
          onDownload={(fmt) => void runExport("godown", fmt)}
        />
        <ExportReportCard
          title="D. Complete Inventory Report"
          description="All companies, all products (including zero stock), all sizes, all godowns, total boxes, and total stock quantity."
          activeJob={job?.id === "complete" ? job : null}
          disabled={!online || job !== null}
          onDownload={(fmt) => void runExport("complete", fmt)}
        />
      </div>

      {/* Legacy quick 3-column size godown sheet — now honours ALL filters */}
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="font-semibold">Quick 3-Column Size-wise Godown Sheet (Excel)</h3>
          <p className="text-sm text-muted">
            Compact sheet with Godown Name, Box, and Tile Code per selected size tab, filtered by all active stock &amp; quantity filters above.
          </p>
        </div>
        <SizeExportButton filters={productFilters} sizeLabels={pickedLabels} godownName={godownName}>
          {pickedLabels.length === 1
            ? `Download ${pickedLabels[0]} Sheet`
            : pickedLabels.length > 1
              ? `Download ${pickedLabels.length} Sizes Sheet`
              : "Download All Sizes Sheet"}
        </SizeExportButton>
      </Card>
    </div>
  );
}

function ExportReportCard({
  title,
  description,
  activeJob,
  disabled,
  onDownload,
}: {
  title: string;
  description: string;
  activeJob: ActiveJob;
  disabled: boolean;
  onDownload: (format: ReportExportFormat) => void;
}) {
  return (
    <Card className="flex flex-col justify-between gap-4 p-4">
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="md"
          disabled={disabled}
          loading={activeJob?.format === "xlsx"}
          onClick={() => onDownload("xlsx")}
        >
          <FileSpreadsheet className="size-4" aria-hidden />
          {activeJob?.format === "xlsx" && activeJob.rows > 0
            ? `${formatNumber(activeJob.rows)} rows…`
            : "Excel (.xlsx)"}
        </Button>
        <Button
          variant="outline"
          size="md"
          disabled={disabled}
          loading={activeJob?.format === "csv"}
          onClick={() => onDownload("csv")}
        >
          <Download className="size-4" aria-hidden />
          {activeJob?.format === "csv" && activeJob.rows > 0
            ? `${formatNumber(activeJob.rows)} rows…`
            : "CSV (.csv)"}
        </Button>
      </div>
    </Card>
  );
}
