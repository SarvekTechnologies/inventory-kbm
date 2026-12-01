import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import { createMasterRecord, updateMasterRecord } from "@/backend/master-data/service";
import { createProduct, updateProduct } from "@/backend/products/service";
import { createBatch } from "@/backend/stock/batches";
import { createStockReceipt } from "@/backend/stock/receipts";
import type { SessionUser } from "@/shared/roles";
import { balanceId } from "@/shared/stock";
import { DEFAULT_UNIT_CONFIG } from "@/shared/units";
import {
  cancelSlip,
  createSlip,
  duplicateSlip,
  finalizeSlip,
  rejectSlip,
  reverseSlip,
  submitSlip,
  updateSlip,
} from "./service";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const PROJECT = "demo-kbm";
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const admin: SessionUser = { uid: "admin-1", email: "a@t.local", displayName: "Admin", role: "admin" };
const staff: SessionUser = { uid: "staff-1", email: "s@t.local", displayName: "Ravi", role: "staff" };
const staff2: SessionUser = { uid: "staff-2", email: "s2@t.local", displayName: "Meena", role: "staff" };

let ids: { g1: string; g2: string; pA: string; pB: string; batch: string };

beforeEach(async () => {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  const [co, cat, size, g1, g2] = await Promise.all([
    createMasterRecord("companies", { name: "Atom" }, admin),
    createMasterRecord("categories", { name: "Floor" }, admin),
    createMasterRecord("sizes", { label: "2x2", sortOrder: 0 }, admin),
    createMasterRecord("godowns", { name: "Main", code: "M", address: "", description: "" }, admin),
    createMasterRecord("godowns", { name: "Second", code: "S", address: "", description: "" }, admin),
  ]);
  const base = { companyId: co.id, categoryId: cat.id, sizeId: size.id, description: "", minStock: "0" };
  const pA = await createProduct({ ...base, name: "A", tileCode: "A1", units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 4, sqftPerBox: "16", precision: { box: 2, piece: 0, sqft: 2 } } }, admin);
  const pB = await createProduct({ ...base, name: "B", tileCode: "B1", units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 8, sqftPerBox: "12", precision: { box: 2, piece: 0, sqft: 2 } } }, admin);
  const batch = await createBatch(pA.id, { batchCode: "L1", shade: "", notes: "" }, admin);
  ids = { g1: g1.id, g2: g2.id, pA: pA.id, pB: pB.id, batch: batch.id };
  await createStockReceipt({ productId: pA.id, godownId: g1.id, batchId: null, type: "OPENING", qty: "10", unit: "box", remarks: "" }, admin);
  await createStockReceipt({ productId: pA.id, godownId: g1.id, batchId: batch.id, type: "OPENING", qty: "5", unit: "box", remarks: "" }, admin);
  await createStockReceipt({ productId: pB.id, godownId: g2.id, batchId: null, type: "OPENING", qty: "3", unit: "box", remarks: "" }, admin);
});

const qty = async (productId: string, godownId: string, batchId: string | null = null) =>
  Number((await adminDb().collection("stockBalances").doc(balanceId(productId, godownId, batchId)).get()).get("qtyMilli"));
const slip = async (id: string) => (await adminDb().collection("loadingSlips").doc(id).get()).data()!;
const fields = { customerName: "Sharma Traders", vehicleNumber: "mh12 ab 1234", remarks: "" };

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect({ status: (error as ApiError).status, code: (error as ApiError).code }).toEqual({ status, code });
  return error as ApiError;
}

function lines() {
  return [
    { productId: ids.pA, godownId: ids.g1, batchId: null, qty: "8", unit: "piece" as const }, // 2 boxes
    { productId: ids.pA, godownId: ids.g1, batchId: ids.batch, qty: "1.5", unit: "box" as const },
    { productId: ids.pB, godownId: ids.g2, batchId: null, qty: "12", unit: "sqft" as const }, // 1 box of B
  ];
}

describe("creating and submitting slips (no stock change)", () => {
  it("numbers slips per day, snapshots products/units, and never touches stock", async () => {
    const a = await createSlip({ ...fields, lines: lines() }, staff);
    const b = await createSlip({ ...fields, lines: [] }, staff);
    expect(a.slipNumber).toMatch(/^LS-\d{8}-0001$/);
    expect(b.slipNumber).toMatch(/^LS-\d{8}-0002$/);
    const s = await slip(a.id);
    expect(s).toMatchObject({ status: "draft", staffId: "staff-1", staffName: "Ravi", vehicleNumber: "MH12 AB 1234", lineCount: 3 });
    expect(s.lines[0]).toMatchObject({
      productName: "A",
      godownName: "Main",
      entered: { qty: "8", unit: "piece" },
      qtyMilli: 2000,
      unitsSnapshot: { primary: "box", piecesPerBox: 4, sqftPerBox: "16", unitsVersion: 1 },
    });
    expect(s.lines[1]).toMatchObject({ batchCode: "L1", qtyMilli: 1500 });
    expect(s.lines[2]).toMatchObject({ qtyMilli: 1000 });
    expect(s.godownIds).toEqual([ids.g1, ids.g2].sort());

    await submitSlip(a.id, staff);
    expect((await slip(a.id)).status).toBe("submitted");
    expect(await qty(ids.pA, ids.g1)).toBe(10_000);
    expect(await qty(ids.pA, ids.g1, ids.batch)).toBe(5000);
    expect((await adminDb().collection("stockMovements").where("type", "==", "SLIP_DEDUCTION").get()).size).toBe(0);
  });

  it("concurrent creation never reuses a slip number", async () => {
    const created = await Promise.all(Array.from({ length: 6 }, () => createSlip({ ...fields, lines: [] }, staff)));
    expect(new Set(created.map((c) => c.slipNumber)).size).toBe(6);
  });

  it("staff can create many slips a day and only see/edit their own", async () => {
    const mine = await createSlip({ ...fields, lines: lines() }, staff);
    await expectApiError(updateSlip(mine.id, { ...fields, lines: [] }, staff2), 404, "not-found");
    await expectApiError(submitSlip(mine.id, staff2), 404, "not-found");
    await expectApiError(cancelSlip(mine.id, staff2), 404, "not-found");
  });

  it("reports every invalid line and accepts nothing", async () => {
    const error = await expectApiError(
      createSlip(
        {
          ...fields,
          lines: [
            { productId: ids.pA, godownId: ids.g1, batchId: null, qty: "1", unit: "box" },
            { productId: ids.pA, godownId: ids.g1, batchId: null, qty: "1.5", unit: "piece" },
            { productId: ids.pB, godownId: ids.g1, batchId: ids.batch, qty: "1", unit: "box" },
          ],
        },
        staff,
      ),
      400,
      "invalid-lines",
    );
    expect((error.details as Array<{ index: number }>).map((d) => d.index)).toEqual([1, 2]);
    expect((await adminDb().collection("loadingSlips").get()).size).toBe(0);
  });

  it("only drafts are editable by staff; submitted slips can be cancelled; submit needs lines", async () => {
    const s = await createSlip({ ...fields, lines: [] }, staff);
    await expectApiError(submitSlip(s.id, staff), 400, "validation-error");
    await updateSlip(s.id, { ...fields, lines: lines(), submit: true }, staff);
    await expectApiError(updateSlip(s.id, { ...fields, lines: [] }, staff), 409, "wrong-status");
    await cancelSlip(s.id, staff);
    expect((await slip(s.id)).status).toBe("cancelled");
    await expectApiError(cancelSlip(s.id, staff), 409, "wrong-status");
  });
});

describe("finalization (admin)", () => {
  it("deducts exactly the slip quantities, records movements and finalizer, and is immutable after", async () => {
    const { id } = await createSlip({ ...fields, lines: lines(), submit: true }, staff);
    const res = await finalizeSlip(id, admin);
    expect(res.movementIds).toHaveLength(3);
    expect(await qty(ids.pA, ids.g1)).toBe(8000);
    expect(await qty(ids.pA, ids.g1, ids.batch)).toBe(3500);
    expect(await qty(ids.pB, ids.g2)).toBe(2000);

    const s = await slip(id);
    expect(s).toMatchObject({ status: "finalized", finalizedBy: "admin-1", finalizedByName: "Admin" });
    expect(s.finalizedAt).toBeDefined();
    const m = await adminDb().collection("stockMovements").where("refId", "==", id).get();
    expect(m.docs.map((d) => d.data()).every((d) => d.type === "SLIP_DEDUCTION" && d.qtyMilli < 0)).toBe(true);

    await expectApiError(updateSlip(id, { ...fields, lines: [] }, admin), 409, "wrong-status");
    await expectApiError(rejectSlip(id, { reason: "late" }, admin), 409, "wrong-status");
    await expectApiError(cancelSlip(id, staff), 409, "wrong-status");
  });

  it("duplicate finalization is impossible — sequential and concurrent", async () => {
    const { id } = await createSlip({ ...fields, lines: lines(), submit: true }, staff);
    const results = await Promise.allSettled([finalizeSlip(id, admin), finalizeSlip(id, admin), finalizeSlip(id, admin)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await qty(ids.pA, ids.g1)).toBe(8000); // deducted once
    await expectApiError(finalizeSlip(id, admin), 409, "already-finalized");
    expect((await adminDb().collection("stockMovements").where("refId", "==", id).get()).size).toBe(3);
  });

  it("insufficient stock blocks finalization of the whole slip and lists the short lines", async () => {
    const { id } = await createSlip(
      {
        ...fields,
        lines: [
          { productId: ids.pA, godownId: ids.g1, batchId: null, qty: "2", unit: "box" },
          { productId: ids.pB, godownId: ids.g2, batchId: null, qty: "5", unit: "box" }, // only 3
        ],
        submit: true,
      },
      staff,
    );
    const error = await expectApiError(finalizeSlip(id, admin), 409, "insufficient-stock");
    expect(error.details).toEqual([expect.objectContaining({ productId: ids.pB, availableMilli: 3000, requiredMilli: 5000 })]);
    expect(await qty(ids.pA, ids.g1)).toBe(10_000); // nothing partially deducted
    expect((await slip(id)).status).toBe("submitted");
  });

  it("admin can correct a submitted slip, then finalize it", async () => {
    const { id } = await createSlip(
      { ...fields, lines: [{ productId: ids.pB, godownId: ids.g2, batchId: null, qty: "5", unit: "box" }], submit: true },
      staff,
    );
    await updateSlip(id, { ...fields, lines: [{ productId: ids.pB, godownId: ids.g2, batchId: null, qty: "3", unit: "box" }] }, admin);
    expect(await slip(id)).toMatchObject({ status: "submitted", correctedByName: "Admin" });
    await finalizeSlip(id, admin);
    expect(await qty(ids.pB, ids.g2)).toBe(0);
  });

  it("rejection keeps stock and records the reason; staff can copy it into a new draft", async () => {
    const { id } = await createSlip({ ...fields, lines: lines(), submit: true }, staff);
    await expectApiError(rejectSlip(id, { reason: "" }, admin), 400, "validation-error");
    await rejectSlip(id, { reason: "Wrong godown" }, admin);
    expect(await slip(id)).toMatchObject({ status: "rejected", rejectionReason: "Wrong godown", rejectedByName: "Admin" });
    await expectApiError(finalizeSlip(id, admin), 409, "wrong-status");
    const copy = await duplicateSlip(id, staff);
    expect(await slip(copy.id)).toMatchObject({ status: "draft", lineCount: 3 });
    expect(await qty(ids.pA, ids.g1)).toBe(10_000);
  });

  it("uses the unit snapshot from submission even if conversions change before finalizing", async () => {
    const { id } = await createSlip(
      { ...fields, lines: [{ productId: ids.pA, godownId: ids.g1, batchId: null, qty: "8", unit: "piece" }], submit: true },
      staff,
    );
    await updateProduct(ids.pA, { units: { ...DEFAULT_UNIT_CONFIG, piecesPerBox: 8, sqftPerBox: "16", precision: { box: 2, piece: 0, sqft: 2 } } }, admin);
    await finalizeSlip(id, admin);
    expect(await qty(ids.pA, ids.g1)).toBe(8000); // 8 pieces at 4/box = 2 boxes, as submitted
  });

  it("deducting from a godown deactivated after submission still works", async () => {
    const { id } = await createSlip({ ...fields, lines: [{ productId: ids.pB, godownId: ids.g2, batchId: null, qty: "1", unit: "box" }], submit: true }, staff);
    await updateMasterRecord("godowns", ids.g2, { status: "inactive" }, admin);
    await finalizeSlip(id, admin);
    expect(await qty(ids.pB, ids.g2)).toBe(2000);
  });
});

describe("reversal (correction of a finalized slip)", () => {
  it("adds stock back once, with REVERSAL movements and an audit trail", async () => {
    const { id } = await createSlip({ ...fields, lines: lines(), submit: true }, staff);
    await finalizeSlip(id, admin);
    await reverseSlip(id, { reason: "Customer returned load" }, admin);
    expect(await qty(ids.pA, ids.g1)).toBe(10_000);
    expect(await qty(ids.pA, ids.g1, ids.batch)).toBe(5000);
    expect(await slip(id)).toMatchObject({ status: "finalized", reversalReason: "Customer returned load" });
    await expectApiError(reverseSlip(id, { reason: "again" }, admin), 409, "already-reversed");
    const rev = await adminDb().collection("stockMovements").where("type", "==", "REVERSAL").get();
    expect(rev.size).toBe(3);
  });
});

describe("routes & permissions", () => {
  async function callAction(action: string, id: string, user: SessionUser) {
    vi.resetModules();
    vi.doMock("@/backend/auth/session", async (orig) => ({
      ...(await orig<typeof import("@/backend/auth/session")>()),
      verifySession: async () => user,
    }));
    const { POST } = await import("@/app/api/slips/[id]/[action]/route");
    const res = await POST(
      new NextRequest(`http://localhost:3000/api/slips/${id}/${action}`, {
        method: "POST",
        headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", cookie: "__session=x" },
        body: JSON.stringify({ reason: "test reason" }),
      }),
      { params: Promise.resolve({ id, action }) },
    );
    vi.doUnmock("@/backend/auth/session");
    return res.status;
  }

  it("staff cannot finalize, reject or reverse — even their own slip", async () => {
    const { id } = await createSlip({ ...fields, lines: lines(), submit: true }, staff);
    expect(await callAction("finalize", id, staff)).toBe(403);
    expect(await callAction("reject", id, staff)).toBe(403);
    expect(await callAction("reverse", id, staff)).toBe(403);
    expect(await qty(ids.pA, ids.g1)).toBe(10_000);
    expect(await callAction("finalize", id, admin)).toBe(200);
    expect(await callAction("bogus", id, admin)).toBe(404);
  });
});
