"use client";

import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Keyboard, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChoiceButtons } from "@/frontend/components/inventory-add/choice-buttons";
import { PreviewTable, SummaryChips } from "@/frontend/components/inventory-add/preview-table";
import { isBlankTypeRow, newTypeRow, TypeInRows, type TypeRow } from "@/frontend/components/inventory-add/type-in-rows";
import { followFirst, parseLastConversion, readLastConversion, subscribeLastConversion } from "@/frontend/lib/conversion-fill";
import { Button } from "@/frontend/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/frontend/components/ui/card";
import { Field, Input } from "@/frontend/components/ui/input";
import { Select } from "@/frontend/components/ui/select";
import { useToast } from "@/frontend/components/ui/toast";
import { useOnlineStatus } from "@/frontend/hooks/use-online-status";
import { ApiClientError } from "@/frontend/lib/api-client";
import { downloadTemplate, readTable } from "@/frontend/lib/read-sheet";
import { fetchExisting, saveRows, useInvalidateAfterAdd, useSavedConversions, type SaveResult } from "@/frontend/queries/inventory-add";
import { useMasterList } from "@/frontend/queries/master-data";
import { uploadProductPhoto } from "@/frontend/queries/product-photos";
import {
  checkRows,
  normalizeText,
  parseQuantity,
  productKey,
  rowsFromTable,
  summarize,
  type CheckedRow,
  type EntryUnit,
  type UploadRow,
} from "@/shared/inventory-upload";

type Mode = "type" | "file";
type Step = "edit" | "preview" | "saving" | "done";

interface Settings {
  companyId: string;
  sizeId: string;
  godownId: string;
  /** Piece, Box or Bag for every typed row (a file's Unit column wins). */
  unit: EntryUnit;
  /** Box only: also count pieces (1 box = N pieces). Off unless the admin ticks it. */
  withPieces: boolean;
  lowStock: string;
  onExisting: "skip" | "add_stock";
  createMissing: boolean;
}

const START_ROWS = 5;

export function AddInventory() {
  const toast = useToast();
  const online = useOnlineStatus();
  const invalidate = useInvalidateAfterAdd();
  const companies = useMasterList("companies");
  const sizes = useMasterList("sizes");
  const godowns = useMasterList("godowns");
  const categories = useMasterList("categories");

  const activeCompanies = useMemo(() => (companies.data ?? []).filter((c) => c.status === "active"), [companies.data]);
  const activeSizes = useMemo(() => (sizes.data ?? []).filter((s) => s.status === "active"), [sizes.data]);
  const activeGodowns = useMemo(() => (godowns.data ?? []).filter((g) => g.status === "active"), [godowns.data]);

  const [mode, setMode] = useState<Mode>("type");
  const [step, setStep] = useState<Step>("edit");
  const [settings, setSettings] = useState<Settings>({
    companyId: "",
    sizeId: "",
    godownId: "",
    unit: "box",
    withPieces: false,
    lowStock: "",
    onExisting: "skip",
    createMissing: false,
  });
  const [typeRows, setTypeRows] = useState<TypeRow[]>(() => Array.from({ length: START_ROWS }, () => newTypeRow()));
  const [file, setFile] = useState<{ name: string; table: unknown[][] } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [checked, setChecked] = useState<CheckedRow[]>([]);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [photoFailures, setPhotoFailures] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const summary = summarize(checked);
  const toSave = summary.new + summary.addStock;

  const loading = companies.isLoading || sizes.isLoading || godowns.isLoading || categories.isLoading;
  const loadError = companies.error ?? sizes.error ?? godowns.error ?? categories.error;
  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));

  const companyName = activeCompanies.find((c) => c.id === settings.companyId)?.name ?? "";
  const sizeLabel = activeSizes.find((s) => s.id === settings.sizeId)?.label ?? "";
  const godownName = activeGodowns.find((g) => g.id === settings.godownId)?.name ?? "";
  const lowStock = settings.lowStock.trim() ? parseQuantity(settings.lowStock) : null;

  // Box size last used in this tab, and box sizes already saved on the typed tiles.
  const lastUsed = parseLastConversion(useSyncExternalStore(subscribeLastConversion, readLastConversion, () => null));
  const company = activeCompanies.find((c) => c.id === settings.companyId);
  const savedConversions = useSavedConversions(
    mode === "type" ? company : undefined,
    typeRows.map((r) => r.tileCode),
  ).data;
  const savedFor = (tileCode: string) => (company ? savedConversions?.get(productKey(company.name, tileCode)) : undefined);

  /** Rows from the form, or from the file (defaults fill empty cells). */
  function buildRows(): UploadRow[] | null {
    const found: string[] = [];
    let rows: UploadRow[];
    if (mode === "type") {
      if (!companyName) found.push("Choose a company.");
      if (!sizeLabel) found.push("Choose a size.");
      const filled = typeRows.filter((r) => !isBlankTypeRow(r));
      if (!filled.length) found.push("Type at least one tile code.");
      const box = settings.unit === "box";
      const pieces = box && settings.withPieces;
      rows = filled.map((r, i) => ({
        row: i + 1,
        company: companyName,
        size: sizeLabel,
        tileCode: r.tileCode,
        boxes: box ? parseQuantity(r.boxes) : null,
        quantity: box && !pieces ? null : parseQuantity(r.quantity),
        piecesPerBox: pieces ? parseQuantity(r.piecesPerBox) : null,
        sqftPerBox: box ? parseQuantity(r.sqftPerBox) : null,
        unit: settings.unit,
        wantPieces: pieces,
        godown: godownName,
        lowStock,
      }));
    } else {
      if (!file) {
        found.push("Choose a file to upload.");
        rows = [];
      } else {
        const parsed = rowsFromTable(file.table, { company: companyName, size: sizeLabel, godown: godownName, unit: settings.unit });
        found.push(...parsed.problems);
        rows = parsed.rows.map((r) => ({ ...r, lowStock: r.lowStock ?? lowStock }));
      }
    }
    if (lowStock !== null && (Number.isNaN(lowStock) || lowStock < 0)) found.push("Low-stock alert must be a number, 0 or more.");
    setProblems(found);
    return found.length ? null : rows;
  }

  async function check() {
    let rows = buildRows();
    if (!rows) return;
    setChecking(true);
    try {
      const existing = await fetchExisting(rows, activeCompanies);
      if (mode === "type") {
        // Copied (not typed) box sizes give way to the one saved on the tile.
        const filled = typeRows.filter((r) => !isBlankTypeRow(r));
        rows = rows.map((r, i) =>
          !filled[i]?.convTyped && existing.get(productKey(r.company, r.tileCode))?.piecesPerBox
            ? { ...r, piecesPerBox: null, sqftPerBox: null }
            : r,
        );
      }
      const all = (list: { name?: string; label?: string }[] | undefined) =>
        new Set((list ?? []).map((x) => normalizeText(x.name ?? x.label ?? "")));
      setChecked(
        checkRows(rows, {
          companies: all(activeCompanies),
          sizes: all(activeSizes),
          godowns: all(activeGodowns),
          categories: all(categories.data),
          existing,
          createMissing: mode === "file" && settings.createMissing,
          onExisting: settings.onExisting,
        }),
      );
      setStep("preview");
      window.scrollTo({ top: 0 });
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Could not check the rows. Please try again.");
    } finally {
      setChecking(false);
    }
  }

  async function save() {
    setStep("saving");
    setProgress({ done: 0, total: summary.new + summary.addStock });
    try {
      const saved = await saveRows(
        checked,
        { onExisting: settings.onExisting, createMissing: mode === "file" && settings.createMissing },
        (done, total) => setProgress({ done, total }),
      );
      // Photos (type-in only), after their products exist.
      const failures: string[] = [];
      if (mode === "type") {
        const filled = typeRows.filter((r) => !isBlankTypeRow(r));
        for (const s of saved.rows) {
          const photo = filled[s.row - 1]?.photo;
          if (!photo || !s.product_id || s.status === "error") continue;
          try {
            await uploadProductPhoto(s.product_id, photo);
          } catch (error) {
            failures.push(`Row ${s.row} (${filled[s.row - 1]?.tileCode}): ${error instanceof Error ? error.message : "photo not saved"}`);
          }
        }
      }
      setPhotoFailures(failures);
      setResult(saved);
      setStep("done");
      invalidate();
      if (!saved.errors && !failures.length) toast.success("Saved.");
    } catch (error) {
      setStep("preview");
      if (error instanceof ApiClientError && error.code === "partial-save") invalidate();
      toast.error(error instanceof ApiClientError ? error.message : "Could not save. Please try again.");
    } finally {
      setProgress(null);
    }
  }

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    try {
      const table = await readTable(chosen);
      setFile({ name: chosen.name, table });
      setProblems([]);
    } catch (error) {
      setFile(null);
      setProblems([error instanceof Error ? error.message : "This file could not be read."]);
    }
  }

  function startOver() {
    setStep("edit");
    setChecked([]);
    setResult(null);
    setPhotoFailures([]);
    setFile(null);
    setProblems([]);
    // Keep going with the box size used last.
    const last = parseLastConversion(readLastConversion()) ?? undefined;
    setTypeRows(Array.from({ length: START_ROWS }, () => newTypeRow(followFirst(last))));
  }

  if (loadError) {
    return <p role="alert" className="text-danger">Could not load companies and sizes. Check your connection and reload the page.</p>;
  }

  // ── Done ───────────────────────────────────────────────────────────────
  if (step === "done" && result) {
    const failedRows = result.rows.filter((r) => r.status === "error");
    return (
      <div className="flex flex-col gap-5">
        <Header />
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CheckCircle2 className="size-6 text-success" aria-hidden /> Saved
            </CardTitle>
            <CardDescription>Here is what happened.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="New products added" value={result.created} />
              <Stat label="Stock added to existing" value={result.stockAdded} />
              <Stat label="Already existed (skipped)" value={result.skipped} />
              <Stat label="Could not be saved" value={result.errors + summary.error} danger />
            </dl>
            {(failedRows.length > 0 || photoFailures.length > 0) && (
              <div className="rounded-card border border-danger/40 bg-danger-soft/40 p-3 text-sm">
                <p className="font-medium text-danger">These were not saved:</p>
                <ul className="mt-1 list-disc pl-5">
                  {failedRows.map((r) => (
                    <li key={r.row}>
                      Row {r.row}: {r.message}
                    </li>
                  ))}
                  {photoFailures.map((m) => (
                    <li key={m}>Photo — {m}</li>
                  ))}
                </ul>
              </div>
            )}
            {summary.error > 0 && (
              <p className="text-sm text-muted">{summary.error} row(s) with problems were not sent. Fix them and add them again.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="lg" onClick={startOver}>
                Add more
              </Button>
              <Link
                href="/admin/inventory"
                className="inline-flex h-12 items-center rounded-control border border-border px-5 text-base font-medium hover:bg-surface-muted"
              >
                View inventory
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Preview ────────────────────────────────────────────────────────────
  if (step === "preview" || step === "saving") {
    const saving = step === "saving";
    return (
      <div className="flex flex-col gap-5">
        <Header />
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Check before saving</CardTitle>
            <CardDescription>
              Nothing is saved yet. Rows marked &ldquo;Needs fixing&rdquo; will not be saved.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <SummaryChips summary={summary} />
            <PreviewTable rows={checked} />
            <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center gap-2 border-t border-border bg-surface px-5 py-3">
              <Button variant="outline" size="lg" disabled={saving} onClick={() => setStep("edit")}>
                <ArrowLeft className="size-4" aria-hidden /> Back and change
              </Button>
              <Button size="lg" disabled={saving || !toSave || !online} onClick={save}>
                {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
                {saving
                  ? progress && progress.total > 500
                    ? `Saving ${progress.done} of ${progress.total}…`
                    : "Saving…"
                  : toSave
                    ? `Save ${toSave} row${toSave === 1 ? "" : "s"}`
                    : "Nothing to save"}
              </Button>
              {!online && <span className="text-sm text-danger">You&apos;re offline.</span>}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Edit ───────────────────────────────────────────────────────────────
  const noMasterData = !loading && (!activeCompanies.length || !activeSizes.length);
  return (
    <div className="flex flex-col gap-5">
      <Header />

      <ChoiceButtons<Mode>
        name="mode"
        label="How do you want to add?"
        value={mode}
        onChange={(m) => {
          setMode(m);
          setProblems([]);
        }}
        options={[
          { value: "type", label: "Type tile codes", hint: "Choose company and size once" },
          { value: "file", label: "Upload Excel / CSV", hint: "Many products at once" },
        ]}
      />

      {noMasterData && (
        <p className="rounded-card border border-warning/40 bg-warning-soft p-3 text-sm">
          First add at least one{" "}
          <Link className="font-medium underline" href="/admin/companies">
            company
          </Link>{" "}
          and one{" "}
          <Link className="font-medium underline" href="/admin/sizes">
            size
          </Link>
          {activeGodowns.length ? "" : <>, and a <Link className="font-medium underline" href="/admin/godowns">godown</Link> to keep stock in</>}.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{mode === "type" ? "1. Choose for all rows" : "1. Use these when the file leaves a cell empty"}</CardTitle>
          <CardDescription>
            {mode === "type"
              ? "Every tile code you type below gets this company, size and godown."
              : "Your file can have its own Company, Size, Godown and Unit columns. Empty cells use these."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="company" label={mode === "type" ? "Company" : "Company (optional)"}>
            <Select id="company" className="h-11 text-base" value={settings.companyId} disabled={loading} onChange={(e) => set({ companyId: e.target.value })}>
              <option value="">{loading ? "Loading…" : "Choose company"}</option>
              {activeCompanies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="size" label={mode === "type" ? "Size" : "Size (optional)"}>
            <Select id="size" className="h-11 text-base" value={settings.sizeId} disabled={loading} onChange={(e) => set({ sizeId: e.target.value })}>
              <option value="">{loading ? "Loading…" : "Choose size"}</option>
              {activeSizes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="godown" label="Godown for the quantity" hint="Needed when a quantity is entered">
            <Select id="godown" className="h-11 text-base" value={settings.godownId} disabled={loading} onChange={(e) => set({ godownId: e.target.value })}>
              <option value="">{loading ? "Loading…" : "Choose godown"}</option>
              {activeGodowns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-col gap-2">
            <ChoiceButtons<EntryUnit>
              name="unit"
              label={mode === "type" ? "Unit (for every row)" : "Unit (when the file has no Unit column)"}
              value={settings.unit}
              onChange={(unit) => set({ unit })}
              options={[
                { value: "box", label: "Box" },
                { value: "piece", label: "Piece" },
                { value: "bag", label: "Bag" },
              ]}
            />
            {mode === "type" && settings.unit === "box" && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={settings.withPieces}
                  onChange={(e) => set({ withPieces: e.target.checked })}
                />
                <span>
                  Also count pieces (1 box = N pieces)
                  <span className="block text-xs text-muted">Leave unticked for whole boxes only.</span>
                </span>
              </label>
            )}
          </div>
          <Field id="lowStock" label="Low-stock alert (optional)" hint="Warn when stock falls to this number">
            <Input
              id="lowStock"
              inputMode="decimal"
              className="h-11 text-base"
              placeholder="e.g. 20"
              value={settings.lowStock}
              onChange={(e) => set({ lowStock: e.target.value })}
            />
          </Field>
          <ChoiceButtons<"skip" | "add_stock">
            name="onExisting"
            label="If a tile code already exists"
            value={settings.onExisting}
            onChange={(onExisting) => set({ onExisting })}
            options={[
              { value: "skip", label: "Leave it unchanged" },
              { value: "add_stock", label: "Add the quantity to its stock" },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{mode === "type" ? "2. Type tile codes and quantities" : "2. Choose the file"}</CardTitle>
          {mode === "file" && (
            <CardDescription>
              Excel (.xlsx) or CSV. The first row must be the column names, e.g. Tile code, Unit, Boxes, Loose pieces / Bags. Unit is Piece, Box or
              Bag. A new Box item with &ldquo;Pieces per box&rdquo; also counts pieces; without it, it is Box only. Existing items keep their own unit.
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {mode === "type" ? (
            <TypeInRows rows={typeRows} onChange={setTypeRows} unit={settings.unit} withPieces={settings.withPieces} saved={savedFor} lastUsed={lastUsed} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInput}
                  type="file"
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  className="sr-only"
                  onChange={onFile}
                />
                <Button size="lg" onClick={() => fileInput.current?.click()}>
                  <Upload className="size-4" aria-hidden /> {file ? "Choose another file" : "Choose file"}
                </Button>
                <Button size="lg" variant="outline" onClick={() => void downloadTemplate()}>
                  <Download className="size-4" aria-hidden /> Download template
                </Button>
              </div>
              {file && (
                <p className="flex items-center gap-2 text-sm">
                  <FileSpreadsheet className="size-4 text-success" aria-hidden />
                  <span className="font-medium">{file.name}</span>
                  <span className="text-muted">— {Math.max(0, file.table.length - 1)} rows found</span>
                </p>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={settings.createMissing}
                  onChange={(e) => set({ createMissing: e.target.checked })}
                />
                <span>
                  Create new companies and sizes
                  <span className="block text-xs text-muted">Tick this if the file has companies or sizes that are not in the app yet.</span>
                </span>
              </label>
            </>
          )}

          {problems.length > 0 && (
            <ul role="alert" className="list-disc rounded-card border border-danger/40 bg-danger-soft/40 p-3 pl-8 text-sm text-danger">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}

          <div>
            <Button size="lg" disabled={checking || loading} onClick={check}>
              {checking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : mode === "type" ? <Keyboard className="size-4" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
              {checking ? "Checking…" : "Check rows"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Header() {
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Add products &amp; stock</h1>
      <p className="text-sm text-muted">Add new tile codes, or add stock to ones you already have. You will see a check before anything is saved.</p>
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div className="rounded-card border border-border bg-surface p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`tabular text-2xl font-semibold ${danger && value ? "text-danger" : ""}`}>{value}</dd>
    </div>
  );
}
