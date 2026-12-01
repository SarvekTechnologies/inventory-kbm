import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { createMasterRecord, updateMasterRecord } from "@/backend/master-data/service";
import { createProduct, updateProduct } from "@/backend/products/service";
import type { SessionUser } from "@/shared/roles";
import { balanceId, type StockShortage } from "@/shared/stock";
import { DEFAULT_UNIT_CONFIG, type UnitConfig } from "@/shared/units";
import { createBatch, updateBatch } from "./batches";
import { prepareStockChanges } from "./engine";
import { createStockReceipt } from "./receipts";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const PROJECT = "demo-kbm";
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = { uid: "admin-1", email: "a@test.local", displayName: "Admin One", role: "admin" };

const UNITS_A: UnitConfig = { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 4, sqftPerBox: "16", precision: { box: 2, piece: 0, sqft: 2 } };
const UNITS_B: UnitConfig = { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 8, sqftPerBox: "12", precision: { box: 2, piece: 0, sqft: 2 } };

let ids: { company: string; category: string; size: string; gA: string; gB: string; productA: string; productB: string };

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  const [company, category, size, gA, gB] = await Promise.all([
    createMasterRecord("companies", { name: "Atom" }, admin),
    createMasterRecord("categories", { name: "Floor" }, admin),
    createMasterRecord("sizes", { label: "2x2", sortOrder: 0 }, admin),
    createMasterRecord("godowns", { name: "Godown A", code: "GA", address: "", description: "" }, admin),
    createMasterRecord("godowns", { name: "Godown B", code: "GB", address: "", description: "" }, admin),
  ]);
  const base = { companyId: company.id, categoryId: category.id, sizeId: size.id, description: "", minStock: "5" };
  const [productA, productB] = await Promise.all([
    createProduct({ ...base, name: "Product A", tileCode: "A-1", units: UNITS_A }, admin),
    createProduct({ ...base, name: "Product B", tileCode: "B-1", units: UNITS_B }, admin),
  ]);
  ids = { company: company.id, category: category.id, size: size.id, gA: gA.id, gB: gB.id, productA: productA.id, productB: productB.id };
});

const receipt = (o: Record<string, unknown>) =>
  createStockReceipt(
    { productId: ids.productA, godownId: ids.gA, batchId: null, type: "PURCHASE", qty: "10", unit: "box", remarks: "", ...o },
    admin,
  );
const balance = async (productId: string, godownId: string, batchId: string | null) =>
  (await adminDb().collection("stockBalances").doc(balanceId(productId, godownId, batchId)).get()).data();
const product = async (id: string) => (await adminDb().collection("products").doc(id).get()).data()!;

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect({ status: (error as ApiError).status, code: (error as ApiError).code }).toEqual({ status, code });
  return error as ApiError;
}

describe("batches", () => {
  it("creates batches with codes unique per product", async () => {
    await createBatch(ids.productA, { batchCode: "B-2026-01", shade: "Light", notes: "" }, admin);
    await expectApiError(createBatch(ids.productA, { batchCode: "b-2026-01", shade: "", notes: "" }, admin), 409, "duplicate");
    await expect(createBatch(ids.productB, { batchCode: "B-2026-01", shade: "", notes: "" }, admin)).resolves.toHaveProperty("id");
  });

  it("rejects batches for unknown products and edits of another product's batch", async () => {
    await expectApiError(createBatch("missing", { batchCode: "X", shade: "", notes: "" }, admin), 404, "not-found");
    const { id } = await createBatch(ids.productA, { batchCode: "X", shade: "", notes: "" }, admin);
    await expectApiError(updateBatch(ids.productB, id, { shade: "Dark" }, admin), 404, "not-found");
  });
});

describe("stock receipts", () => {
  it("records opening stock: balance, movement with snapshot and before/after, product totals, receipt and audit", async () => {
    const res = await receipt({ type: "OPENING", qty: "10", unit: "box" });
    expect(res.primaryMilli).toBe(10_000);

    expect(await balance(ids.productA, ids.gA, null)).toMatchObject({
      qtyMilli: 10_000,
      batchKey: "_UNBATCHED",
      batchId: null,
      godownName: "Godown A",
      productName: "Product A",
      tileCode: "A-1",
      companyName: "Atom",
      primaryUnit: "box",
      lastMovementId: res.movementId,
    });

    const movement = (await adminDb().collection("stockMovements").doc(res.movementId).get()).data()!;
    expect(movement).toMatchObject({
      type: "OPENING",
      qtyMilli: 10_000,
      entered: { qty: "10", unit: "box" },
      unitsSnapshot: { primary: "box", piecesPerBox: 4, sqftPerBox: "16", unitsVersion: 1 },
      balanceBeforeMilli: 0,
      balanceAfterMilli: 10_000,
      refType: "stockReceipt",
      refId: res.receiptId,
      performedBy: "admin-1",
      performedByName: "Admin One",
    });
    expect(movement.dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect(await product(ids.productA)).toMatchObject({
      totalStockMilli: 10_000,
      stockByGodown: { [ids.gA]: 10_000 },
      stockGodownIds: [ids.gA],
      lowStock: false,
    });
    expect((await adminDb().collection("stockReceipts").doc(res.receiptId).get()).data()).toMatchObject({
      primaryMilli: 10_000,
      movementId: res.movementId,
    });
    const audit = await adminDb().collection("auditLogs").where("action", "==", "stock.opening").get();
    expect(audit.size).toBe(1);
  });

  it("opening stock can only be recorded once per balance; additions accumulate", async () => {
    await receipt({ type: "OPENING", qty: "10" });
    await expectApiError(receipt({ type: "OPENING", qty: "1" }), 409, "opening-exists");
    await receipt({ type: "PURCHASE", qty: "8", unit: "piece" }); // 8 pcs = 2 boxes
    await receipt({ type: "PURCHASE", qty: "16", unit: "sqft" }); // 16 sq ft = 1 box
    expect((await balance(ids.productA, ids.gA, null))!.qtyMilli).toBe(13_000);
    const movements = await adminDb().collection("stockMovements").where("productId", "==", ids.productA).get();
    const afters = movements.docs.map((d) => d.get("balanceAfterMilli")).sort((a, b) => a - b);
    expect(afters).toEqual([10_000, 12_000, 13_000]);
  });

  it("keeps product + godown + batch balances separate (never merged)", async () => {
    const b1 = await createBatch(ids.productA, { batchCode: "B1", shade: "", notes: "" }, admin);
    const b2 = await createBatch(ids.productA, { batchCode: "B2", shade: "", notes: "" }, admin);
    await receipt({ qty: "1" });
    await receipt({ qty: "2", batchId: b1.id });
    await receipt({ qty: "3", batchId: b2.id });
    await receipt({ qty: "4", godownId: ids.gB, batchId: b1.id });
    expect((await balance(ids.productA, ids.gA, null))!.qtyMilli).toBe(1000);
    expect((await balance(ids.productA, ids.gA, b1.id))!).toMatchObject({ qtyMilli: 2000, batchCode: "B1" });
    expect((await balance(ids.productA, ids.gA, b2.id))!.qtyMilli).toBe(3000);
    expect((await balance(ids.productA, ids.gB, b1.id))!.qtyMilli).toBe(4000);
    expect(await product(ids.productA)).toMatchObject({
      totalStockMilli: 10_000,
      stockByGodown: { [ids.gA]: 6000, [ids.gB]: 4000 },
      stockGodownIds: [ids.gA, ids.gB].sort(),
    });
  });

  it("uses each product's own conversion", async () => {
    await receipt({ productId: ids.productA, qty: "8", unit: "piece" });
    await receipt({ productId: ids.productB, qty: "8", unit: "piece" });
    expect((await balance(ids.productA, ids.gA, null))!.qtyMilli).toBe(2000);
    expect((await balance(ids.productB, ids.gA, null))!.qtyMilli).toBe(1000);
  });

  it("rejects bad conversions, disallowed precision, inactive godowns/batches and foreign batches — writing nothing", async () => {
    const six = await createProduct(
      { companyId: ids.company, categoryId: ids.category, sizeId: ids.size, description: "", minStock: "0", name: "Six", tileCode: "S-6", units: { ...UNITS_A, piecesPerBox: 6 } },
      admin,
    );
    await expectApiError(receipt({ productId: six.id, qty: "1", unit: "piece" }), 400, "conversion-inexact");
    await expectApiError(receipt({ qty: "1.5", unit: "piece" }), 400, "conversion-too-many-decimals");
    await expectApiError(receipt({ qty: "0" }), 400, "conversion-not-positive");

    await updateMasterRecord("godowns", ids.gB, { status: "inactive" }, admin);
    await expectApiError(receipt({ godownId: ids.gB }), 400, "validation-error");

    const foreign = await createBatch(ids.productB, { batchCode: "FB", shade: "", notes: "" }, admin);
    await expectApiError(receipt({ batchId: foreign.id }), 400, "validation-error");

    const inactive = await createBatch(ids.productA, { batchCode: "OLD", shade: "", notes: "" }, admin);
    await updateBatch(ids.productA, inactive.id, { status: "inactive" }, admin);
    await expectApiError(receipt({ batchId: inactive.id }), 400, "validation-error");

    expect((await adminDb().collection("stockMovements").get()).size).toBe(0);
    expect((await adminDb().collection("stockBalances").get()).size).toBe(0);
    expect((await product(ids.productA)).totalStockMilli).toBe(0);
  });

  it("updates the low-stock flag as stock crosses the threshold (min 5 boxes)", async () => {
    await receipt({ qty: "3" });
    expect((await product(ids.productA)).lowStock).toBe(true);
    await receipt({ qty: "3" });
    expect((await product(ids.productA)).lowStock).toBe(false);
  });

  it("concurrent receipts to the same balance all count (transactional)", async () => {
    await Promise.all(Array.from({ length: 8 }, () => receipt({ qty: "1.25" })));
    expect((await balance(ids.productA, ids.gA, null))!.qtyMilli).toBe(10_000);
    expect((await product(ids.productA)).totalStockMilli).toBe(10_000);
    expect((await adminDb().collection("stockMovements").get()).size).toBe(8);
  });
});

describe("stock engine deductions (used by slips/transfers later)", () => {
  async function deduct(lines: Array<{ productId: string; godownId: string; qty: string; unit?: "box" | "piece" | "sqft" }>) {
    return adminDb().runTransaction(async (tx) => {
      const prepared = await prepareStockChanges(
        tx,
        lines.map((l, i) => ({
          productId: l.productId,
          godownId: l.godownId,
          batchId: null,
          direction: -1 as const,
          type: "SLIP_DEDUCTION" as const,
          quantity: { entered: { qty: l.qty, unit: l.unit ?? "box" } },
          refType: "test",
          refId: "t1",
          refLineIndex: i,
        })),
        admin,
      );
      return prepared.commit();
    });
  }

  it("deducts, never below zero, and reports every short line without partial writes", async () => {
    await receipt({ productId: ids.productA, qty: "5" });
    await receipt({ productId: ids.productB, qty: "1" });

    const error = await expectApiError(
      deduct([
        { productId: ids.productA, godownId: ids.gA, qty: "3" },
        { productId: ids.productA, godownId: ids.gA, qty: "3" }, // same balance: 6 > 5
        { productId: ids.productB, godownId: ids.gA, qty: "2" },
      ]),
      409,
      "insufficient-stock",
    );
    const details = error.details as StockShortage[];
    expect(details).toHaveLength(2);
    expect(details.find((d) => d.productId === ids.productA)).toMatchObject({ availableMilli: 5000, requiredMilli: 6000 });
    expect((await balance(ids.productA, ids.gA, null))!.qtyMilli).toBe(5000);
    expect((await balance(ids.productB, ids.gA, null))!.qtyMilli).toBe(1000);

    const ok = await deduct([
      { productId: ids.productA, godownId: ids.gA, qty: "2" },
      { productId: ids.productA, godownId: ids.gA, qty: "4", unit: "piece" },
    ]);
    expect(ok).toHaveLength(2);
    expect((await balance(ids.productA, ids.gA, null))!.qtyMilli).toBe(2000);
    const m = (await adminDb().collection("stockMovements").doc(ok[1]!).get()).data()!;
    expect(m).toMatchObject({ qtyMilli: -1000, balanceBeforeMilli: 3000, balanceAfterMilli: 2000 });
    expect((await product(ids.productA)).stockGodownIds).toEqual([ids.gA]);

    await deduct([{ productId: ids.productA, godownId: ids.gA, qty: "2" }]);
    expect(await product(ids.productA)).toMatchObject({ totalStockMilli: 0, stockGodownIds: [] });
  });
});

describe("denormalised copies stay current", () => {
  it("product, company, godown and batch renames reach the balances", async () => {
    const b = await createBatch(ids.productA, { batchCode: "B1", shade: "", notes: "" }, admin);
    await receipt({ batchId: b.id });
    await updateProduct(ids.productA, { name: "Product A Plus", tileCode: "A-2" }, admin);
    await updateMasterRecord("companies", ids.company, { name: "Atomix" }, admin);
    await updateMasterRecord("godowns", ids.gA, { name: "Main Godown" }, admin);
    await updateBatch(ids.productA, b.id, { batchCode: "B1-R" }, admin);
    const bal = (await balance(ids.productA, ids.gA, b.id))!;
    expect(bal).toMatchObject({ productName: "Product A Plus", tileCode: "A-2", companyName: "Atomix", godownName: "Main Godown", batchCode: "B1-R" });
    expect(bal.searchTokens).toEqual(expect.arrayContaining(["a-2", "atomix"]));
  });

  it("primary unit can't change once stock exists", async () => {
    await receipt({ qty: "1" });
    await expectApiError(
      updateProduct(ids.productA, { units: { ...UNITS_A, primary: "piece", alternatives: ["box"] } }, admin),
      409,
      "units-locked",
    );
  });
});

describe("routes", () => {
  it("staff cannot add stock (403, nothing written)", async () => {
    vi.resetModules();
    vi.doMock("@/backend/auth/session", async (orig) => ({
      ...(await orig<typeof import("@/backend/auth/session")>()),
      verifySession: async () => ({ uid: "s1", email: null, displayName: "Staff", role: "staff" }),
    }));
    const { POST } = await import("@/app/api/stock/receipts/route");
    const res = await POST(
      new NextRequest("http://localhost:3000/api/stock/receipts", {
        method: "POST",
        headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", cookie: "__session=x" },
        body: JSON.stringify({ productId: ids.productA, godownId: ids.gA, batchId: null, type: "PURCHASE", qty: "100", unit: "box", remarks: "" }),
      }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(403);
    expect((await adminDb().collection("stockBalances").get()).size).toBe(0);
    vi.doUnmock("@/backend/auth/session");
  });
});
