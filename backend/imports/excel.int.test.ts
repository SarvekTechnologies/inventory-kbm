import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildExport } from "@/backend/exports/service";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { createMasterRecord } from "@/backend/master-data/service";
import { createProduct } from "@/backend/products/service";
import { createSlip, finalizeSlip } from "@/backend/slips/service";
import type { ImportRow } from "@/shared/imports";
import type { SessionUser } from "@/shared/roles";
import { balanceId } from "@/shared/stock";
import { DEFAULT_UNIT_CONFIG } from "@/shared/units";
import { processImportChunk, startImport, validateImportRows } from "./service";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = { uid: "admin-1", email: "a@t.local", displayName: "Admin", role: "admin" };
const staff: SessionUser = { uid: "staff-1", email: "s@t.local", displayName: "S", role: "staff" };
let ids: { atom: string; floor: string; s2x2: string; main: string };

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/demo-kbm/databases/(default)/documents`, { method: "DELETE" });
  const [atom, floor, s2x2, main] = await Promise.all([
    createMasterRecord("companies", { name: "Atom" }, admin),
    createMasterRecord("categories", { name: "Floor Tiles" }, admin),
    createMasterRecord("sizes", { label: "2x2", sortOrder: 0 }, admin),
    createMasterRecord("godowns", { name: "Main", code: "MAIN", address: "", description: "" }, admin),
  ]);
  ids = { atom: atom.id, floor: floor.id, s2x2: s2x2.id, main: main.id };
});

const row = (o: ImportRow = {}): ImportRow => ({
  tileCode: "AT-1",
  name: "Imported One",
  company: "atom",
  category: "FLOOR TILES",
  size: "2 x 2",
  primaryUnit: "Boxes",
  piecesPerBox: "4",
  sqftPerBox: "16",
  ...o,
});

async function runImport(rows: ImportRow[], createMissing = false) {
  const { importId } = await startImport({ fileName: "test.xlsx", totalRows: rows.length, createMissing }, admin);
  const results = await processImportChunk(importId, { startIndex: 0, rows }, admin);
  const job = (await adminDb().collection("imports").doc(importId).get()).data()!;
  return { results, job };
}

describe("Excel import", () => {
  it("validates without writing: matches names case/space-insensitively and reports every problem per row", async () => {
    await createProduct({ companyId: ids.atom, categoryId: ids.floor, sizeId: ids.s2x2, description: "", minStock: "0", name: "Existing", tileCode: "AT-9", units: DEFAULT_UNIT_CONFIG }, admin);
    const results = await validateImportRows({
      createMissing: false,
      rows: [
        row(),
        row({ tileCode: "AT-9" }),
        row({ tileCode: "AT-2", company: "Nitco", primaryUnit: "bags", piecesPerBox: "0" }),
        row({ tileCode: "AT-3", openingQty: "5", openingGodown: "NOPE" }),
      ],
    });
    expect(results.map((r) => r.status)).toEqual(["ok", "duplicate", "error", "error"]);
    expect(results[2]!.errors.join(" ")).toMatch(/Company "Nitco" doesn't exist/);
    expect(results[2]!.errors.join(" ")).toMatch(/Primary unit/);
    expect(results[3]!.errors.join(" ")).toMatch(/Godown code "NOPE"/);
    expect((await adminDb().collection("products").get()).size).toBe(1);
  });

  it("imports valid rows with opening stock, skips duplicates without changing them, and records failures", async () => {
    const existing = await createProduct({ companyId: ids.atom, categoryId: ids.floor, sizeId: ids.s2x2, description: "keep me", minStock: "0", name: "Existing", tileCode: "AT-9", units: DEFAULT_UNIT_CONFIG }, admin);
    const { results, job } = await runImport([
      row({ openingGodown: "main", openingQty: "8", openingUnit: "pcs", openingBatch: "L1" }),
      row({ tileCode: "AT-9", name: "Should not overwrite" }),
      row({ tileCode: "AT-5", sqftPerBox: "abc" }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["ok", "duplicate", "error"]);
    expect(job).toMatchObject({ status: "completed", created: 1, skipped: 1, failed: 1, processedRows: 3 });
    expect(job.rowErrors).toEqual([expect.objectContaining({ row: 4 })]);

    const kept = (await adminDb().collection("products").doc(existing.id).get()).data()!;
    expect(kept).toMatchObject({ name: "Existing", description: "keep me" });

    const imported = (await adminDb().collection("products").where("tileCode", "==", "AT-1").get()).docs[0]!;
    expect(imported.data()).toMatchObject({ name: "Imported One", sizeLabel: "2×2", totalStockMilli: 2000 });
    const batch = (await adminDb().collection("batches").where("productId", "==", imported.id).get()).docs[0]!;
    const bal = await adminDb().collection("stockBalances").doc(balanceId(imported.id, ids.main, batch.id)).get();
    expect(bal.get("qtyMilli")).toBe(2000); // 8 pieces at 4/box
    const moves = await adminDb().collection("stockMovements").where("productId", "==", imported.id).get();
    expect(moves.docs[0]!.get("type")).toBe("OPENING");
  });

  it("creates missing companies/categories/sizes only when asked", async () => {
    const off = await runImport([row({ company: "Nitco", category: "Outdoor", size: "4x4" })]);
    expect(off.job.failed).toBe(1);
    const on = await runImport([row({ company: "Nitco", category: "Outdoor", size: "4x4" }), row({ tileCode: "AT-2", company: "NITCO", category: "outdoor", size: "4 X 4" })], true);
    expect(on.job).toMatchObject({ created: 2, failed: 0 });
    expect((await adminDb().collection("companies").where("nameNorm", "==", "nitco").get()).size).toBe(1);
    expect((await adminDb().collection("sizes").where("labelNorm", "==", "4x4").get()).size).toBe(1);
  });

  it("refuses chunks for a finished import", async () => {
    const { results } = await runImport([row()]);
    expect(results[0]!.status).toBe("ok");
    const jobs = await adminDb().collection("imports").get();
    const error = await processImportChunk(jobs.docs[0]!.id, { startIndex: 1, rows: [row({ tileCode: "X" })] }, admin).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
  });
});

describe("Excel export", () => {
  async function read(buffer: ArrayBuffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    return wb;
  }
  const values = (ws: ExcelJS.Worksheet) =>
    ws.getSheetValues().slice(1).map((r) => (Array.isArray(r) ? r.slice(1) : []));

  it("template has every column and a help sheet", async () => {
    const { buffer, fileName } = await buildExport("template", new URLSearchParams(), admin);
    expect(fileName).toMatch(/^kbm-template-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const wb = await read(buffer);
    expect(values(wb.getWorksheet("Products")!)[0]).toContain("Tile code *");
    expect(wb.getWorksheet("How to fill")).toBeDefined();
  });

  it("inventory export respects filters and records them; slips export has one row per line", async () => {
    await runImport([row({ openingGodown: "MAIN", openingQty: "10" }), row({ tileCode: "AT-2", name: "Second", openingGodown: "MAIN", openingQty: "3" })]);
    const p1 = (await adminDb().collection("products").where("tileCode", "==", "AT-1").get()).docs[0]!;

    const all = await read((await buildExport("inventory", new URLSearchParams(), admin)).buffer);
    expect(values(all.getWorksheet("Inventory")!).length).toBe(3); // header + 2

    const filtered = await read((await buildExport("inventory", new URLSearchParams("q=AT-2"), admin)).buffer);
    const rows = values(filtered.getWorksheet("Inventory")!);
    expect(rows.length).toBe(2);
    expect(rows[1]![0]).toBe("AT-2");
    const infoRows = values(filtered.getWorksheet("Info")!).map((r) => r.join("|"));
    expect(infoRows.some((r) => r.startsWith("Filter: search|AT-2"))).toBe(true);

    const s = await createSlip({ customerName: "C", vehicleNumber: "", remarks: "", lines: [{ productId: p1.id, godownId: ids.main, batchId: null, qty: "2", unit: "box" }, { productId: p1.id, godownId: ids.main, batchId: null, qty: "4", unit: "piece" }], submit: true }, staff);
    await finalizeSlip(s.id, admin);
    const slips = await read((await buildExport("slips", new URLSearchParams(), admin)).buffer);
    expect(values(slips.getWorksheet("Slip lines")!).length).toBe(3);

    const moves = await read((await buildExport("movements", new URLSearchParams("type=SLIP_DEDUCTION"), admin)).buffer);
    expect(values(moves.getWorksheet("Movements")!).length).toBe(3);

    const godown = await read((await buildExport("godown-stock", new URLSearchParams(), admin)).buffer);
    const g = values(godown.getWorksheet("Godown stock")!);
    expect(g.find((r) => r[1] === "AT-1")?.[6]).toBe(7); // 10 − 2 − 1 boxes
  });

  it("rejects bad date ranges and unknown kinds", async () => {
    await expect(buildExport("slips", new URLSearchParams("from=2026-12-01&to=2026-01-01"), admin)).rejects.toBeInstanceOf(ApiError);
    await expect(buildExport("bogus" as never, new URLSearchParams(), admin)).rejects.toBeInstanceOf(ApiError);
  });
});
