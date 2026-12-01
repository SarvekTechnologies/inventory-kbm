import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { createMasterRecord, updateMasterRecord } from "@/backend/master-data/service";
import { createProduct } from "@/backend/products/service";
import type { SessionUser } from "@/shared/roles";
import { balanceId } from "@/shared/stock";
import { DEFAULT_UNIT_CONFIG } from "@/shared/units";
import { createBatch } from "./batches";
import { createAdjustment, createTransfer } from "./operations";
import { createStockReceipt } from "./receipts";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = { uid: "admin-1", email: "a@t.local", displayName: "Admin", role: "admin" };
let ids: { g1: string; g2: string; p: string; batch: string };

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/demo-kbm/databases/(default)/documents`, { method: "DELETE" });
  const [co, cat, size, g1, g2] = await Promise.all([
    createMasterRecord("companies", { name: "Atom" }, admin),
    createMasterRecord("categories", { name: "Floor" }, admin),
    createMasterRecord("sizes", { label: "2x2", sortOrder: 0 }, admin),
    createMasterRecord("godowns", { name: "Main", code: "M", address: "", description: "" }, admin),
    createMasterRecord("godowns", { name: "Second", code: "S", address: "", description: "" }, admin),
  ]);
  const p = await createProduct(
    { companyId: co.id, categoryId: cat.id, sizeId: size.id, description: "", minStock: "0", name: "A", tileCode: "A1", units: { ...DEFAULT_UNIT_CONFIG, precision: { box: 2, piece: 0, sqft: 2 } } },
    admin,
  );
  const batch = await createBatch(p.id, { batchCode: "L1", shade: "", notes: "" }, admin);
  ids = { g1: g1.id, g2: g2.id, p: p.id, batch: batch.id };
  await createStockReceipt({ productId: p.id, godownId: g1.id, batchId: null, type: "OPENING", qty: "10", unit: "box", remarks: "" }, admin);
  await createStockReceipt({ productId: p.id, godownId: g1.id, batchId: batch.id, type: "OPENING", qty: "4", unit: "box", remarks: "" }, admin);
});

const qty = async (godownId: string, batchId: string | null = null) =>
  Number((await adminDb().collection("stockBalances").doc(balanceId(ids.p, godownId, batchId)).get()).get("qtyMilli") ?? 0);
const total = async () => Number((await adminDb().collection("products").doc(ids.p).get()).get("totalStockMilli"));

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect({ status: (error as ApiError).status, code: (error as ApiError).code }).toEqual({ status, code });
}

describe("godown transfers", () => {
  it("moves stock atomically, keeps the batch, preserves the total, and records both movements", async () => {
    const before = await total();
    const res = await createTransfer({ productId: ids.p, fromGodownId: ids.g1, toGodownId: ids.g2, batchId: ids.batch, qty: "8", unit: "piece", remarks: "Rebalance" }, admin);
    expect(res.primaryMilli).toBe(2000);
    expect(await qty(ids.g1, ids.batch)).toBe(2000);
    expect(await qty(ids.g2, ids.batch)).toBe(2000);
    expect(await total()).toBe(before);
    const p = (await adminDb().collection("products").doc(ids.p).get()).data()!;
    expect(p.stockByGodown).toEqual({ [ids.g1]: 12_000, [ids.g2]: 2000 });

    const moves = await adminDb().collection("stockMovements").where("refId", "==", res.transferId).get();
    const byType = Object.fromEntries(moves.docs.map((d) => [d.get("type"), d.data()]));
    expect(byType.TRANSFER_OUT).toMatchObject({ godownId: ids.g1, qtyMilli: -2000, balanceBeforeMilli: 4000, balanceAfterMilli: 2000 });
    expect(byType.TRANSFER_IN).toMatchObject({ godownId: ids.g2, qtyMilli: 2000, balanceBeforeMilli: 0, balanceAfterMilli: 2000 });
    expect((await adminDb().collection("transfers").doc(res.transferId).get()).data()).toMatchObject({ primaryMilli: 2000, movementOutId: expect.any(String) });
  });

  it("refuses more than the source has, same godown, and an inactive destination — writing nothing", async () => {
    await expectApiError(
      createTransfer({ productId: ids.p, fromGodownId: ids.g1, toGodownId: ids.g2, batchId: null, qty: "11", unit: "box", remarks: "" }, admin),
      409,
      "insufficient-stock",
    );
    await expectApiError(
      createTransfer({ productId: ids.p, fromGodownId: ids.g1, toGodownId: ids.g1, batchId: null, qty: "1", unit: "box", remarks: "" }, admin),
      400,
      "validation-error",
    );
    await updateMasterRecord("godowns", ids.g2, { status: "inactive" }, admin);
    await expectApiError(
      createTransfer({ productId: ids.p, fromGodownId: ids.g1, toGodownId: ids.g2, batchId: null, qty: "1", unit: "box", remarks: "" }, admin),
      400,
      "validation-error",
    );
    expect(await qty(ids.g1)).toBe(10_000);
    expect((await adminDb().collection("transfers").get()).size).toBe(0);
  });
});

describe("stock adjustments", () => {
  it("increases and decreases with a reason, never below zero", async () => {
    await createAdjustment({ productId: ids.p, godownId: ids.g1, batchId: null, direction: "decrease", qty: "1.5", unit: "box", reason: "Breakage" }, admin);
    expect(await qty(ids.g1)).toBe(8500);
    await createAdjustment({ productId: ids.p, godownId: ids.g2, batchId: null, direction: "increase", qty: "2", unit: "box", reason: "Count found extra" }, admin);
    expect(await qty(ids.g2)).toBe(2000);
    await expectApiError(
      createAdjustment({ productId: ids.p, godownId: ids.g2, batchId: null, direction: "decrease", qty: "3", unit: "box", reason: "Too much" }, admin),
      409,
      "insufficient-stock",
    );
    await expectApiError(
      createAdjustment({ productId: ids.p, godownId: ids.g1, batchId: null, direction: "decrease", qty: "1", unit: "box", reason: "" }, admin),
      400,
      "validation-error",
    );
    const adj = await adminDb().collection("stockMovements").where("type", "==", "ADJUSTMENT").get();
    expect(adj.docs.map((d) => d.get("remarks")).sort()).toEqual(["Breakage", "Count found extra"]);
    expect((await adminDb().collection("auditLogs").where("action", "==", "stock.adjust").get()).size).toBe(2);
  });
});

describe("ledger completeness", () => {
  it("every balance equals the sum of its movements", async () => {
    await createTransfer({ productId: ids.p, fromGodownId: ids.g1, toGodownId: ids.g2, batchId: null, qty: "3", unit: "box", remarks: "" }, admin);
    await createAdjustment({ productId: ids.p, godownId: ids.g2, batchId: null, direction: "decrease", qty: "1", unit: "box", reason: "Damage" }, admin);
    const balances = await adminDb().collection("stockBalances").get();
    const movements = await adminDb().collection("stockMovements").get();
    for (const b of balances.docs) {
      const sum = movements.docs
        .filter((m) => m.get("productId") === b.get("productId") && m.get("godownId") === b.get("godownId") && m.get("batchKey") === b.get("batchKey"))
        .reduce((s, m) => s + Number(m.get("qtyMilli")), 0);
      expect(sum).toBe(b.get("qtyMilli"));
    }
  });
});
