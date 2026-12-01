"use client";

import { Table2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";

/** Card wrapper giving every chart a title and a table view (accessibility + exact values). */
export function ChartCard({
  title,
  description,
  chart,
  table,
  actions,
}: {
  title: string;
  description?: string;
  chart: ReactNode;
  table: { head: string[]; rows: Array<Array<string | number>> };
  actions?: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          <button
            type="button"
            onClick={() => setShowTable((v) => !v)}
            aria-pressed={showTable}
            className="flex items-center gap-1 rounded-control px-2 py-1 text-xs text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Table2 className="size-3.5" aria-hidden /> {showTable ? "Chart" : "Table"}
          </button>
        </div>
      </CardHeader>
      <CardContent>
        {showTable ? (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  {table.head.map((h, i) => (
                    <th key={h} scope="col" className={i === 0 ? "py-1.5 pr-3 font-medium" : "py-1.5 text-right font-medium"}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    {r.map((c, j) => (
                      <td key={j} className={j === 0 ? "py-1.5 pr-3" : "tabular py-1.5 text-right"}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          chart
        )}
      </CardContent>
    </Card>
  );
}

export function ChartEmpty({ children }: { children: ReactNode }) {
  return <p className="flex h-40 items-center justify-center text-sm text-muted">{children}</p>;
}
