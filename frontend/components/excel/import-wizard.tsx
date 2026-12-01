"use client";

import { CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/frontend/components/ui/badge";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Select } from "@/frontend/components/ui/select";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { apiFetch, ApiClientError } from "@/frontend/lib/api-client";
import { cn } from "@/frontend/lib/cn";
import { ExportButton } from "./export-button";
import {
  autoMapColumns,
  IMPORT_CHUNK,
  IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  type ImportColumnKey,
  type ImportRow,
  type RowResult,
} from "@/shared/imports";
import { normalizeText } from "@/shared/normalize";

type Step = "upload" | "map" | "review" | "running" | "done";

interface Parsed {
  fileName: string;
  headers: string[];
  data: string[][];
}

/** Reads the first worksheet in the browser (exceljs loaded only on this page). */
async function readWorkbook(file: File): Promise<Parsed> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("The file has no worksheets.");
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) values.push(row.getCell(c).text.trim());
    rows.push(values);
  });
  const [headers = [], ...data] = rows;
  return { fileName: file.name, headers, data: data.filter((r) => r.some(Boolean)) };
}

export function ImportWizard() {
  const toast = useToast();
  const online = useOnlineStatus();
  const [step, setStep] = useState<Step>("upload");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<ImportColumnKey, number>>>({});
  const [createMissing, setCreateMissing] = useState(false);
  const [results, setResults] = useState<RowResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState({ created: 0, skipped: 0, failed: 0 });

  const rows: ImportRow[] = useMemo(() => {
    if (!parsed) return [];
    return parsed.data.map((r) => Object.fromEntries(Object.entries(mapping).map(([k, idx]) => [k, r[idx!] ?? ""])) as ImportRow);
  }, [parsed, mapping]);

  const missingRequired = IMPORT_COLUMNS.filter((c) => c.required && mapping[c.key] === undefined);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      toast.error("Choose an .xlsx file (Excel 2007 or newer).");
      return;
    }
    setBusy(true);
    try {
      const p = await readWorkbook(file);
      if (p.data.length === 0) throw new Error("No data rows found below the header row.");
      if (p.data.length > MAX_IMPORT_ROWS) throw new Error(`At most ${MAX_IMPORT_ROWS} rows per import (this file has ${p.data.length}).`);
      setParsed(p);
      setMapping(autoMapColumns(p.headers));
      setStep("map");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read the file.");
    } finally {
      setBusy(false);
    }
  }

  async function validate() {
    setBusy(true);
    try {
      const all: RowResult[] = [];
      for (let i = 0; i < rows.length; i += 500) {
        const res = await apiFetch<{ results: RowResult[] }>("/api/imports/validate", { body: { rows: rows.slice(i, i + 500), createMissing } });
        all.push(...res.results.map((r) => ({ ...r, index: r.index + i })));
      }
      // Duplicates inside the file itself (same company + tile code).
      const seen = new Map<string, number>();
      rows.forEach((r, i) => {
        const key = `${normalizeText(r.company ?? "")}|${normalizeText(r.tileCode ?? "")}`;
        if (seen.has(key)) {
          all[i] = { ...all[i]!, status: "error", errors: [...all[i]!.errors, `Same company and tile code as row ${seen.get(key)! + 2}.`] };
        } else seen.set(key, i);
      });
      setResults(all);
      setStep("review");
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Validation failed.");
    } finally {
      setBusy(false);
    }
  }

  const counts = useMemo(
    () => ({
      ok: results.filter((r) => r.status === "ok").length,
      duplicate: results.filter((r) => r.status === "duplicate").length,
      error: results.filter((r) => r.status === "error").length,
    }),
    [results],
  );

  async function run() {
    const indexes = results.filter((r) => r.status === "ok").map((r) => r.index);
    if (indexes.length === 0) return;
    setStep("running");
    setProgress({ done: 0, total: indexes.length });
    const totals = { created: 0, skipped: 0, failed: 0 };
    try {
      const { importId } = await apiFetch<{ importId: string }>("/api/imports", {
        body: { fileName: parsed!.fileName, totalRows: indexes.length, createMissing },
      });
      for (let i = 0; i < indexes.length; i += IMPORT_CHUNK) {
        const slice = indexes.slice(i, i + IMPORT_CHUNK);
        const res = await apiFetch<{ results: RowResult[] }>(`/api/imports/${importId}/rows`, {
          body: { startIndex: i, rows: slice.map((idx) => rows[idx]!) },
        });
        res.results.forEach((r, j) => {
          totals[r.status === "ok" ? "created" : r.status === "duplicate" ? "skipped" : "failed"]++;
          const original = slice[j]!;
          setResults((prev) => prev.map((p) => (p.index === original ? { ...r, index: original } : p)));
        });
        setProgress({ done: Math.min(i + IMPORT_CHUNK, indexes.length), total: indexes.length });
        setSummary({ ...totals });
      }
      setStep("done");
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "The import stopped. Rows already imported are kept.");
      setStep("done");
    }
  }

  function reset() {
    setStep("upload");
    setParsed(null);
    setResults([]);
    setSummary({ created: 0, skipped: 0, failed: 0 });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-info-soft text-primary">
            <FileSpreadsheet className="size-5" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Import products from Excel</h1>
            <p className="text-sm text-muted">Every row is checked before anything is saved. Existing products are never overwritten.</p>
          </div>
        </div>
        <ExportButton kind="template">Download template</ExportButton>
      </div>

      <ol className="flex gap-2 text-xs text-muted" aria-label="Steps">
        {(["upload", "map", "review", "running", "done"] as Step[]).map((s, i) => (
          <li key={s} className={cn("rounded-full px-2.5 py-1", step === s ? "bg-primary text-primary-foreground" : "bg-surface-muted")}>
            {i + 1}. {{ upload: "File", map: "Columns", review: "Check", running: "Import", done: "Summary" }[s]}
          </li>
        ))}
      </ol>

      {step === "upload" && (
        <Card>
          <CardContent className="flex flex-col items-center gap-4 py-10">
            <label className="flex cursor-pointer flex-col items-center gap-2 rounded-card border border-dashed border-border px-10 py-8 text-center hover:bg-surface-muted focus-within:outline-2 focus-within:outline-ring">
              <Upload className="size-8 text-muted" aria-hidden />
              <span className="font-medium">{busy ? "Reading…" : "Choose an Excel file (.xlsx)"}</span>
              <span className="text-xs text-muted">First sheet, first row = column headings. Up to {MAX_IMPORT_ROWS} rows.</span>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" disabled={busy} onChange={(e) => void onFile(e.target.files?.[0])} />
            </label>
          </CardContent>
        </Card>
      )}

      {step === "map" && parsed && (
        <Card>
          <CardHeader>
            <CardTitle>Match columns — {parsed.fileName}</CardTitle>
            <CardDescription>{parsed.data.length} data rows. Columns were matched by heading; adjust any that are wrong.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {IMPORT_COLUMNS.map((c) => (
                <label key={c.key} className="flex flex-col gap-1 text-sm">
                  <span>
                    {c.label} {c.required && <span className="text-danger">*</span>}
                  </span>
                  <Select
                    value={mapping[c.key] ?? ""}
                    onChange={(e) => setMapping((m) => ({ ...m, [c.key]: e.target.value === "" ? undefined : Number(e.target.value) }))}
                    invalid={c.required && mapping[c.key] === undefined}
                  >
                    <option value="">— not in file —</option>
                    {parsed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} />
              <span>
                Create companies, categories and sizes that don&apos;t exist yet
                <span className="block text-xs text-muted">Off: rows naming unknown ones are reported as errors.</span>
              </span>
            </label>
            {missingRequired.length > 0 && <p className="text-sm text-danger">Required: {missingRequired.map((c) => c.label).join(", ")}</p>}
            <div className="flex gap-2">
              <Button variant="outline" onClick={reset}>
                Start over
              </Button>
              <Button onClick={validate} loading={busy} disabled={!online || missingRequired.length > 0}>
                Check rows
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {(step === "review" || step === "running" || step === "done") && (
        <Card>
          <CardHeader>
            <CardTitle>
              {step === "review" ? "Check before importing" : step === "running" ? "Importing…" : "Import finished"}
            </CardTitle>
            <CardDescription>
              {step === "review"
                ? `${counts.ok} ready · ${counts.duplicate} already exist (will be skipped) · ${counts.error} with problems (will be skipped)`
                : `${summary.created} created · ${summary.skipped} skipped · ${summary.failed} failed`}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {step !== "review" && (
              <div className="flex flex-col gap-1">
                <div className="h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
                  <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
                </div>
                <p className="text-xs text-muted">
                  {progress.done} of {progress.total} rows
                </p>
              </div>
            )}
            <div className="max-h-[50dvh] overflow-auto rounded-control border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-border text-left text-xs text-muted">
                    <th className="px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Tile code</th>
                    <th className="px-3 py-2 font-medium">Product</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.index} className="border-b border-border last:border-0 align-top">
                      <td className="tabular px-3 py-2 text-muted">{r.index + 2}</td>
                      <td className="px-3 py-2 font-mono text-xs">{rows[r.index]?.tileCode}</td>
                      <td className="px-3 py-2">{rows[r.index]?.name}</td>
                      <td className="px-3 py-2">
                        <Badge tone={r.status === "ok" ? "success" : r.status === "duplicate" ? "warning" : "danger"}>
                          {r.status === "ok" ? (step === "done" ? "Created" : "Ready") : r.status === "duplicate" ? "Exists" : "Problem"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted">{[...r.errors, ...r.notes].join(" ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex gap-2">
              {step === "review" && (
                <>
                  <Button variant="outline" onClick={() => setStep("map")}>
                    Back
                  </Button>
                  <Button onClick={run} disabled={!online || counts.ok === 0}>
                    Import {counts.ok} product{counts.ok === 1 ? "" : "s"}
                  </Button>
                </>
              )}
              {step === "done" && (
                <Button onClick={reset}>
                  <CheckCircle2 className="size-4" aria-hidden /> Import another file
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
