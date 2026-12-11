"use client";

import { useMemo, useState } from "react";
import { CompanyTable } from "@/frontend/components/dashboard/admin-dashboard";
import { ExportButton, SizeExportButton } from "@/frontend/components/excel/export-button";
import { SizePicker } from "@/frontend/components/inventory/size-picker";
import { Card } from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { useMasterList } from "@/frontend/queries/master-data";

/** Reports: size-wise Excel, stock by company, and full Excel downloads of the inventory. */
export function ReportsPage() {
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const sizes = (useMasterList("sizes").data ?? []).filter((s) => s.status === "active");
  const [sizeReportIds, setSizeReportIds] = useState<string[]>([]);
  const [sizeCompanyId, setSizeCompanyId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [fullSizeIds, setFullSizeIds] = useState<string[]>([]);

  const pickedLabels = useMemo(
    () => sizes.filter((s) => sizeReportIds.includes(s.id)).map((s) => s.label),
    [sizes, sizeReportIds],
  );

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-2xl font-semibold">Reports</h1>
        <p className="text-muted">Size-wise godown report, stock totals, and full inventory Excel exports.</p>
      </header>

      <Card className="flex flex-col gap-3 p-4">
        <div>
          <h2 className="text-lg font-semibold">Size-wise Godown Report (Excel)</h2>
          <p className="text-sm text-muted">Simple Excel with Godown Name, Box, and Tile Code only for the size(s) you choose.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-52">
            <SizePicker sizes={sizes} value={sizeReportIds} onChange={setSizeReportIds} />
          </div>
          <Select aria-label="Company for size report" className="h-11 min-w-52 text-base" value={sizeCompanyId} onChange={(e) => setSizeCompanyId(e.target.value)}>
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <SizeExportButton sizeIds={sizeReportIds} sizeLabels={pickedLabels} companyId={sizeCompanyId}>
            {pickedLabels.length === 1
              ? `Download ${pickedLabels[0]} Excel`
              : pickedLabels.length > 1
                ? `Download ${pickedLabels.length} sizes Excel`
                : "Download Size Excel (All sizes)"}
          </SizeExportButton>
        </div>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">Download full inventory (Excel)</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Company" className="h-11 min-w-52 text-base" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <div className="min-w-48">
            <SizePicker sizes={sizes} value={fullSizeIds} onChange={setFullSizeIds} />
          </div>
          <ExportButton filters={{ companyId, sizeIds: fullSizeIds }}>Download all tiles</ExportButton>
          <ExportButton filters={{ companyId, sizeIds: fullSizeIds, lowOnly: true }}>Download low-stock tiles</ExportButton>
        </div>
      </Card>

      <CompanyTable />
    </div>
  );
}
