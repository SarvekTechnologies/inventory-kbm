import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminDb } from "@/backend/firebase/admin";
import { createMasterRecord } from "@/backend/master-data/service";
import { createProduct, updateProduct } from "@/backend/products/service";
import { createSlip, finalizeSlip, reverseSlip } from "@/backend/slips/service";
import { createAdjustment, createTransfer } from "@/backend/stock/operations";
import { createStockReceipt } from "@/backend/stock/receipts";
import type { SessionUser } from "@/shared/roles";
import { businessDateKey } from "@/shared/stock";
import { DEFAULT_UNIT_CONFIG } from "@/shared/units";
import { rebuildStats } from "./rebuild";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = { uid: "admin-1", email: "a@t.local", displayName: "Admin", role: "admin" };
const staff: SessionUser = { uid: "staff-1", email: "s@t.local", displayName: "S", role: "staff" };

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/demo-kbm/databases/(default)/documents`, { method: "DELETE" });
});

const doc = async (path: string) => (await adminDb().doc(path).get()).data() ?? {};

describe("dashboard read models", () => {
  it("stay equal to a full rebuild from balances and movements after every kind of operation", async () => {
    const [co, floor, wall, size, g1, g2] = await Promise.all([
      createMasterRecord("companies", { name: "Atom" }, admin),
      createMasterRecord("categories", { name: "Floor" }, admin),
      createMasterRecord("categories", { name: "Wall" }, admin),
      createMasterRecord("sizes", { label: "2x2", sortOrder: 0 }, admin),
      createMasterRecord("godowns", { name: "Main", code: "M", address: "", description: "" }, admin),
      createMasterRecord("godowns", { name: "B", code: "B", address: "", description: "" }, admin),
    ]);
    const base = { companyId: co.id, sizeId: size.id, description: "", minStock: "0" };
    const box = await createProduct({ ...base, categoryId: floor.id, name: "Boxed", tileCode: "X1", units: { ...DEFAULT_UNIT_CONFIG, precision: { box: 2, piece: 0, sqft: 2 } } }, admin);
    const pc = await createProduct({ ...base, categoryId: wall.id, name: "Pieces", tileCode: "X2", units: { ...DEFAULT_UNIT_CONFIG, primary: "piece", alternatives: ["box"], piecesPerBox: 6, sqftPerBox: "9", precision: { box: 2, piece: 0, sqft: 2 } } }, admin);

    await createStockReceipt({ productId: box.id, godownId: g1.id, batchId: null, type: "OPENING", qty: "10", unit: "box", remarks: "" }, admin);
    await createStockReceipt({ productId: pc.id, godownId: g1.id, batchId: null, type: "OPENING", qty: "2", unit: "box", remarks: "" }, admin);
    await createTransfer({ productId: box.id, fromGodownId: g1.id, toGodownId: g2.id, batchId: null, qty: "3", unit: "box", remarks: "" }, admin);
    await createAdjustment({ productId: pc.id, godownId: g1.id, batchId: null, direction: "decrease", qty: "2", unit: "piece", reason: "Broken" }, admin);
    const s = await createSlip({ customerName: "", vehicleNumber: "", remarks: "", lines: [{ productId: box.id, godownId: g2.id, batchId: null, qty: "1", unit: "box" }], submit: true }, staff);
    await finalizeSlip(s.id, admin);
    await reverseSlip(s.id, { reason: "returned" }, admin);
    await updateProduct(box.id, { categoryId: wall.id }, admin); // stock moves category

    const live = { stock: await doc("stats/stock"), today: await doc(`dailyStats/${businessDateKey()}`) };
    expect(live.stock.total).toEqual({ box: 10_000, piece: 10_000 });
    expect(live.stock.byGodown).toEqual({ [g1.id]: { box: 7000, piece: 10_000 }, [g2.id]: { box: 3000 } });
    expect(live.stock.byCategory).toEqual({ [floor.id]: { box: 0 }, [wall.id]: { box: 10_000, piece: 10_000 } });
    expect(live.today).toMatchObject({
      in: { box: 11_000, piece: 12_000 }, // opening 10 + reversal 1 boxes; 12 pieces opening
      out: { box: 1000, piece: 2000 },
      finalizedSlips: 1,
      reversedSlips: 1,
    });
    expect(live.today.byType.TRANSFER_OUT).toEqual({ box: 3000 });

    await rebuildStats();
    const rebuilt = { stock: await doc("stats/stock"), today: await doc(`dailyStats/${businessDateKey()}`) };
    expect(rebuilt.stock.total).toEqual(live.stock.total);
    expect(rebuilt.stock.byGodown).toEqual(live.stock.byGodown);
    // A rebuild only lists categories that currently hold stock.
    expect(rebuilt.stock.byCategory[wall.id]).toEqual(live.stock.byCategory[wall.id]);
    expect(rebuilt.today.in).toEqual(live.today.in);
    expect(rebuilt.today.out).toEqual(live.today.out);
    expect(rebuilt.today.finalizedSlips).toBe(1);
  });
});
