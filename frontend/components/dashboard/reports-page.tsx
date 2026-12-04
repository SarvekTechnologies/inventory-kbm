"use client";

import { useState } from "react";
import { CompanyTable } from "@/frontend/components/dashboard/admin-dashboard";
import { ExportButton } from "@/frontend/components/excel/export-button";
import { Card } from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { useMasterList } from "@/frontend/queries/master-data";

/** Reports: stock by company, and Excel downloads of the inventory. */
export function ReportsPage() {
  const companies = (useMasterList("companies").data ?? []).filter((c) => c.status === "active");
  const [companyId, setCompanyId] = useState("");
  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-2xl font-semibold">Reports</h1>
        <p className="text-muted">Stock totals, and the full inventory as an Excel file.</p>
      </header>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">Download inventory (Excel)</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Company" className="h-12 min-w-56 text-base" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <ExportButton filters={{ companyId }}>Download all tiles</ExportButton>
          <ExportButton filters={{ companyId, lowOnly: true }}>Download low-stock tiles</ExportButton>
        </div>
      </Card>

      <CompanyTable />
    </div>
  );
}
