"use client";

import { AlertTriangle, CheckCircle2, CircleSlash, PlusCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { cn } from "@/frontend/lib/cn";
import { describeBoxSize } from "@/shared/boxes";
import { type CheckedRow, type CheckSummary, type RowStatus } from "@/shared/inventory-upload";
import { formatQty, SETUP_LABEL } from "@/shared/units";

const num = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? "—" : n.toLocaleString("en-IN"));

const STATUS: Record<RowStatus, { label: string; tone: "success" | "info" | "neutral" | "danger"; icon: typeof CheckCircle2 }> = {
  new: { label: "Will be added", tone: "success", icon: CheckCircle2 },
  "add-stock": { label: "Add to stock", tone: "info", icon: PlusCircle },
  skip: { label: "Already exists", tone: "neutral", icon: CircleSlash },
  error: { label: "Needs fixing", tone: "danger", icon: AlertTriangle },
};

const SHOW_LIMIT = 300;

export function SummaryChips({ summary }: { summary: CheckSummary }) {
  const items: [string, number, string][] = [
    ["Will be added", summary.new, "text-success"],
    ["Add to stock", summary.addStock, "text-primary"],
    ["Already exist (skipped)", summary.skip, "text-muted"],
    ["Need fixing", summary.error, "text-danger"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([label, n, color]) => (
        <div key={label} className="rounded-card border border-border bg-surface p-3">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className={cn("tabular text-2xl font-semibold", n ? color : "text-muted")}>{n}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Every checked row with what will happen to it and why. Problems first. */
export function PreviewTable({ rows }: { rows: CheckedRow[] }) {
  const problems = rows.filter((r) => r.status === "error").length;
  const [onlyProblems, setOnlyProblems] = useState(problems > 0);
  const shown = useMemo(() => {
    const list = onlyProblems ? rows.filter((r) => r.status === "error") : [...rows].sort((a, b) => Number(b.status === "error") - Number(a.status === "error"));
    return list;
  }, [rows, onlyProblems]);

  return (
    <div className="flex flex-col gap-3">
      {problems > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
          Show only rows that need fixing ({problems})
        </label>
      )}
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full text-sm">
          <thead className="bg-surface-muted text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Row</th>
              <th className="px-3 py-2 font-medium">Tile code</th>
              <th className="px-3 py-2 font-medium">Company</th>
              <th className="px-3 py-2 font-medium">Size</th>
              <th className="px-3 py-2 font-medium">Unit</th>
              <th className="px-3 py-2 text-right font-medium">Boxes</th>
              <th className="px-3 py-2 text-right font-medium">Pieces / Bags</th>
              <th className="px-3 py-2 font-medium">Box size</th>
              <th className="px-3 py-2 text-right font-medium">Stock to add</th>
              <th className="px-3 py-2 text-right font-medium">Sq. Ft. (info)</th>
              <th className="px-3 py-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, SHOW_LIMIT).map((r) => {
              const s = STATUS[r.status];
              return (
                <tr key={r.row} className={cn("border-t border-border align-top", r.status === "error" && "bg-danger-soft/40")}>
                  <td className="tabular px-3 py-2 text-muted">{r.row}</td>
                  <td className="px-3 py-2 font-medium">{r.tileCode || "—"}</td>
                  <td className="px-3 py-2">{r.company || "—"}</td>
                  <td className="px-3 py-2">{r.size || "—"}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">
                    {r.calc.setup ? SETUP_LABEL[r.calc.setup] : "—"}
                    {r.calc.setup && r.status !== "new" && <span className="block text-muted">saved on item</span>}
                  </td>
                  <td className="tabular px-3 py-2 text-right">{num(r.boxes)}</td>
                  <td className="tabular px-3 py-2 text-right whitespace-nowrap">
                    {r.quantity === null || Number.isNaN(r.quantity) ? "—" : formatQty(r.quantity, r.unit === "bag" ? "bag" : "piece")}
                  </td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">
                    {describeBoxSize(r.calc.piecesPerBox, r.calc.sqftPerBox) ??
                      (r.calc.setup === "box" && r.calc.sqftPerBox ? `1 box = ${num(r.calc.sqftPerBox)} sq ft` : <span className="text-muted">—</span>)}
                    {r.calc.boxSizeFrom === "saved" && <span className="block text-muted">saved on tile</span>}
                    {r.calc.boxSizeFrom === "file" && <span className="block text-muted">from this row</span>}
                    {r.calc.sqftFrom === "size" && r.calc.piecesPerBox && <span className="block text-muted">sq ft from size {r.size}</span>}
                    {r.calc.differs !== null && <span className="block text-warning">row says {r.calc.differs} per box</span>}
                    {r.calc.productId && r.calc.setup === "box_piece" && (
                      <a
                        href={`/admin/products/${r.calc.productId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 block font-medium text-primary underline"
                      >
                        Edit conversion
                      </a>
                    )}
                  </td>
                  <td className="tabular px-3 py-2 text-right font-semibold whitespace-nowrap">
                    {r.calc.total === null || !r.calc.stockUnit ? "—" : formatQty(r.calc.total, r.calc.stockUnit)}
                  </td>
                  <td className="tabular px-3 py-2 text-right">{num(r.calc.sqft)}</td>
                  <td className="px-3 py-2">
                    <Badge tone={s.tone}>
                      <s.icon className="size-3.5" aria-hidden /> {s.label}
                    </Badge>
                    {r.messages.map((m) => (
                      <p key={m} className={cn("mt-1 text-xs", r.status === "error" ? "text-danger" : "text-muted")}>
                        {m}
                      </p>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length > SHOW_LIMIT && (
        <p className="text-sm text-muted">
          Showing the first {SHOW_LIMIT} of {shown.length} rows. All of them are counted above.
        </p>
      )}
    </div>
  );
}
