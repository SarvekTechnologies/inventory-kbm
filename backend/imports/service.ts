import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { createMasterRecord } from "@/backend/master-data/service";
import { createProduct } from "@/backend/products/service";
import { createBatch } from "@/backend/stock/batches";
import { createStockReceipt } from "@/backend/stock/receipts";
import { ConversionError, convertEntry } from "@/shared/conversion";
import {
  importChunkInput,
  parseUnit,
  startImportInput,
  validateImportInput,
  type ImportRow,
  type RowResult,
} from "@/shared/imports";
import { normalizeSize, normalizeText } from "@/shared/normalize";
import { productInput } from "@/shared/products";
import type { SessionUser } from "@/shared/roles";
import { decimalPattern, UNITS, type Unit, type UnitConfig } from "@/shared/units";

/**
 * Excel product import. Rows are validated on the server (never trusted
 * from the browser), existing products are never overwritten (duplicates
 * are skipped and reported), and each row is written through the normal
 * services — so uniqueness, audit, stock movements and dashboard read
 * models behave exactly as for manual entry. Processing happens in small
 * chunks driven by the client, which shows progress.
 */

type MasterKey = "companies" | "categories" | "sizes";
interface Ref {
  id: string;
  active: boolean;
}
interface Lookups {
  companies: Map<string, Ref>;
  categories: Map<string, Ref>;
  sizes: Map<string, Ref>;
  godowns: Map<string, Ref & { name: string }>;
}

async function loadLookups(): Promise<Lookups> {
  const db = adminDb();
  const [companies, categories, sizes, godowns] = await Promise.all(
    ["companies", "categories", "sizes", "godowns"].map((c) => db.collection(c).select("nameNorm", "labelNorm", "codeNorm", "name", "status").get()),
  );
  const toMap = (snap: FirebaseFirestore.QuerySnapshot, field: string) =>
    new Map(snap.docs.map((d) => [String(d.get(field)), { id: d.id, active: d.get("status") === "active" }]));
  return {
    companies: toMap(companies!, "nameNorm"),
    categories: toMap(categories!, "nameNorm"),
    sizes: toMap(sizes!, "labelNorm"),
    godowns: new Map(godowns!.docs.map((d) => [String(d.get("codeNorm")), { id: d.id, active: d.get("status") === "active", name: String(d.get("name")) }])),
  };
}

const NORMALIZE: Record<MasterKey, (s: string) => string> = { companies: normalizeText, categories: normalizeText, sizes: normalizeSize };

interface Prepared {
  result: RowResult;
  /** Names of masters to create (when allowed), keyed by type. */
  missing: Partial<Record<MasterKey, string>>;
  product?: Omit<ReturnType<typeof productInput.parse>, "companyId" | "categoryId" | "sizeId"> & { companyId?: string; categoryId?: string; sizeId?: string };
  opening?: { godownId: string; batchCode: string; qty: string; unit: Unit };
  dupKey?: string;
}

const t = (v: string | undefined) => (v ?? "").trim();

function prepareRow(index: number, row: ImportRow, lk: Lookups, createMissing: boolean): Prepared {
  const errors: string[] = [];
  const notes: string[] = [];
  const missing: Prepared["missing"] = {};

  const ref = (type: MasterKey, label: string, value: string) => {
    if (!value) {
      errors.push(`${label} is required.`);
      return undefined;
    }
    const found = lk[type].get(NORMALIZE[type](value));
    if (found) {
      if (!found.active) errors.push(`${label} "${value}" is inactive.`);
      return found.id;
    }
    if (createMissing) {
      missing[type] = value;
      notes.push(`${label} "${value}" will be created.`);
    } else {
      errors.push(`${label} "${value}" doesn't exist.`);
    }
    return undefined;
  };
  const companyId = ref("companies", "Company", t(row.company));
  const categoryId = ref("categories", "Category", t(row.category));
  const sizeId = ref("sizes", "Size", t(row.size));

  const primary = parseUnit(row.primaryUnit);
  if (!primary) errors.push(`Primary unit must be box, piece or sq ft (got "${t(row.primaryUnit)}").`);
  const altRaw = t(row.alternativeUnits);
  // Without a valid primary unit the alternatives can't be derived (and would only add a confusing error).
  const alternatives = !primary
    ? []
    : altRaw
      ? [...new Set(altRaw.split(/[,;/]+/).map((u) => parseUnit(u)).filter((u): u is Unit => u !== null))].filter((u) => u !== primary)
      : UNITS.filter((u) => u !== primary);
  const piecesPerBox = Number(t(row.piecesPerBox));
  const units: UnitConfig = {
    primary: primary ?? "box",
    alternatives,
    piecesPerBox,
    sqftPerBox: t(row.sqftPerBox),
    precision: { box: 2, piece: 0, sqft: 2 },
  };

  const candidate = {
    name: t(row.name),
    tileCode: t(row.tileCode),
    companyId: companyId ?? "pending",
    categoryId: categoryId ?? "pending",
    sizeId: sizeId ?? "pending",
    description: t(row.description),
    units,
    minStock: t(row.minStock) || "0",
  };
  const parsed = productInput.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 4)) {
      const field = String(issue.path[issue.path.length - 1] ?? "");
      if (["companyId", "categoryId", "sizeId"].includes(field)) continue;
      errors.push(`${field || "Row"}: ${issue.message}`);
    }
  }

  let opening: Prepared["opening"];
  const openingQty = t(row.openingQty);
  if (openingQty && openingQty !== "0") {
    const code = normalizeText(t(row.openingGodown));
    const godown = code ? lk.godowns.get(code) : undefined;
    const unit = row.openingUnit ? parseUnit(row.openingUnit) : primary;
    if (!code) errors.push("Opening stock needs a godown code.");
    else if (!godown) errors.push(`Godown code "${t(row.openingGodown)}" doesn't exist.`);
    else if (!godown.active) errors.push(`Godown "${godown.name}" is inactive.`);
    if (!unit) errors.push(`Opening stock unit must be box, piece or sq ft.`);
    if (!decimalPattern().test(openingQty)) errors.push(`Opening stock qty "${openingQty}" is not a number.`);
    else if (unit && parsed.success) {
      try {
        convertEntry({ qty: openingQty, unit }, units, 1);
      } catch (e) {
        errors.push(`Opening stock: ${e instanceof ConversionError ? e.message : "invalid quantity"}`);
      }
    }
    if (godown && unit) opening = { godownId: godown.id, batchCode: t(row.openingBatch), qty: openingQty, unit };
  }

  const status = errors.length ? "error" : "ok";
  return {
    result: { index, status, errors, notes },
    missing,
    product: parsed.success ? { ...parsed.data, companyId, categoryId, sizeId } : undefined,
    opening,
    dupKey: companyId && candidate.tileCode ? `${companyId}__${encodeURIComponent(normalizeText(candidate.tileCode))}` : undefined,
  };
}

/** Marks rows whose company + tile code already exists as "duplicate" (never overwritten). */
async function markExisting(prepared: Prepared[]) {
  const withKeys = prepared.filter((p) => p.result.status === "ok" && p.dupKey);
  if (withKeys.length === 0) return;
  const db = adminDb();
  const snaps = await db.getAll(...withKeys.map((p) => db.collection("productCodes").doc(p.dupKey!)));
  snaps.forEach((s, i) => {
    if (s.exists) {
      withKeys[i]!.result.status = "duplicate";
      withKeys[i]!.result.notes.push("A product with this company and tile code already exists — it will be skipped, not changed.");
    }
  });
}

/** Dry run: validate rows and report per-row status. Writes nothing. */
export async function validateImportRows(raw: unknown): Promise<RowResult[]> {
  const parsed = validateImportInput.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, "validation-error", "Invalid import request.");
  const lk = await loadLookups();
  const prepared = parsed.data.rows.map((r, i) => prepareRow(i, r, lk, parsed.data.createMissing));
  await markExisting(prepared);
  return prepared.map((p) => p.result);
}

export async function startImport(raw: unknown, actor: SessionUser): Promise<{ importId: string }> {
  const parsed = startImportInput.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, "validation-error", "Invalid import request.");
  const ref = adminDb().collection("imports").doc();
  await ref.create({
    ...parsed.data,
    status: "running",
    processedRows: 0,
    created: 0,
    skipped: 0,
    failed: 0,
    rowErrors: [],
    createdBy: actor.uid,
    createdByName: actor.displayName,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await writeAuditLog({ action: "imports.start", actorId: actor.uid, actorName: actor.displayName, targetType: "imports", targetId: ref.id, meta: { fileName: parsed.data.fileName, rows: parsed.data.totalRows } });
  return { importId: ref.id };
}

async function ensureMaster(type: MasterKey, name: string, lk: Lookups, actor: SessionUser): Promise<string> {
  const key = NORMALIZE[type](name);
  const known = lk[type].get(key);
  if (known) return known.id;
  try {
    const input = type === "sizes" ? { label: name, sortOrder: 0 } : { name };
    const { id } = await createMasterRecord(type, input, actor);
    lk[type].set(key, { id, active: true });
    return id;
  } catch (error) {
    // Created concurrently by another chunk/admin: reload and use it.
    if (error instanceof ApiError && error.code === "duplicate") {
      const fresh = await loadLookups();
      const found = fresh[type].get(key);
      if (found) {
        lk[type].set(key, found);
        return found.id;
      }
    }
    throw error;
  }
}

/** Process one chunk (≤ 50 rows). Each row is its own transaction(s). */
export async function processImportChunk(importId: string, raw: unknown, actor: SessionUser): Promise<RowResult[]> {
  const parsed = importChunkInput.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, "validation-error", "Invalid import chunk.");
  const db = adminDb();
  const ref = db.collection("imports").doc(importId);
  const job = await ref.get();
  if (!job.exists) throw new ApiError(404, "not-found", "Import not found.");
  if (job.get("status") !== "running") throw new ApiError(409, "import-finished", "This import has already finished.");
  const createMissing = job.get("createMissing") === true;

  const lk = await loadLookups();
  const { startIndex, rows } = parsed.data;
  const prepared = rows.map((r, i) => prepareRow(startIndex + i, r, lk, createMissing));
  await markExisting(prepared);

  const results: RowResult[] = [];
  let created = 0;
  let skipped = 0;
  let failed = 0;
  for (const p of prepared) {
    const r = p.result;
    if (r.status === "duplicate") {
      skipped++;
      results.push(r);
      continue;
    }
    if (r.status === "error" || !p.product) {
      failed++;
      results.push({ ...r, status: "error" });
      continue;
    }
    try {
      const companyId = p.product.companyId ?? (await ensureMaster("companies", p.missing.companies!, lk, actor));
      const categoryId = p.product.categoryId ?? (await ensureMaster("categories", p.missing.categories!, lk, actor));
      const sizeId = p.product.sizeId ?? (await ensureMaster("sizes", p.missing.sizes!, lk, actor));
      const { id } = await createProduct({ ...p.product, companyId, categoryId, sizeId }, actor);
      if (p.opening) {
        const batchId = p.opening.batchCode ? (await createBatch(id, { batchCode: p.opening.batchCode, shade: "", notes: "Imported" }, actor)).id : null;
        await createStockReceipt(
          { productId: id, godownId: p.opening.godownId, batchId, type: "OPENING", qty: p.opening.qty, unit: p.opening.unit, remarks: `Excel import ${importId}` },
          actor,
        );
      }
      created++;
      results.push(r);
    } catch (error) {
      if (error instanceof ApiError && error.code === "duplicate") {
        skipped++;
        results.push({ ...r, status: "duplicate", notes: ["Already exists — skipped, not changed."] });
      } else {
        failed++;
        results.push({ ...r, status: "error", errors: [error instanceof ApiError ? error.message : "Unexpected error while saving this row."] });
        if (!(error instanceof ApiError)) console.error("[imports] row failed", error);
      }
    }
  }

  await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    const processed = Number(cur.get("processedRows") ?? 0) + rows.length;
    const total = Number(cur.get("totalRows"));
    const rowErrors = [...((cur.get("rowErrors") as Array<{ row: number; message: string }>) ?? [])];
    for (const r of results) if (r.status === "error" && rowErrors.length < 500) rowErrors.push({ row: r.index + 2, message: r.errors.join(" ") });
    tx.update(ref, {
      processedRows: processed,
      created: FieldValue.increment(created),
      skipped: FieldValue.increment(skipped),
      failed: FieldValue.increment(failed),
      rowErrors,
      updatedAt: FieldValue.serverTimestamp(),
      ...(processed >= total ? { status: "completed", completedAt: FieldValue.serverTimestamp() } : {}),
    });
    if (processed >= total) {
      await writeAuditLog(
        {
          action: "imports.complete",
          actorId: actor.uid,
          actorName: actor.displayName,
          targetType: "imports",
          targetId: importId,
          meta: { created: Number(cur.get("created") ?? 0) + created, skipped: Number(cur.get("skipped") ?? 0) + skipped, failed: Number(cur.get("failed") ?? 0) + failed },
        },
        tx,
      );
    }
  });
  return results;
}
