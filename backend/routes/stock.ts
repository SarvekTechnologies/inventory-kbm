import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import { createBatch, updateBatch } from "@/backend/stock/batches";
import { createAdjustment, createTransfer } from "@/backend/stock/operations";
import { createStockReceipt } from "@/backend/stock/receipts";

const ID = /^[A-Za-z0-9]{1,64}$/;
const anyObject = z.record(z.string(), z.unknown());

function checkId(id: string, what: string) {
  if (!ID.test(id)) throw new ApiError(404, "not-found", `${what} not found.`);
  return id;
}

/** POST /api/products/{id}/batches */
export const createBatchRoute = withAuth<{ id: string }>("products.manage", async (request, { user, params }) => {
  const { id } = await params;
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createBatch(checkId(id, "Product"), body, user), { status: 201 });
});

/** PATCH /api/products/{id}/batches/{batchId} */
export const updateBatchRoute = withAuth<{ id: string; batchId: string }>(
  "products.manage",
  async (request, { user, params }) => {
    const { id, batchId } = await params;
    const body = await parseJson(request, anyObject);
    return NextResponse.json(await updateBatch(checkId(id, "Product"), checkId(batchId, "Batch"), body, user));
  },
);

/** POST /api/stock/receipts — opening stock / stock added (admin only) */
export const createStockReceiptRoute = withAuth("stock.receive", async (request, { user }) => {
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createStockReceipt(body, user), { status: 201 });
});

/** POST /api/stock/transfers — move stock between godowns (admin only) */
export const createTransferRoute = withAuth("stock.transfer", async (request, { user }) => {
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createTransfer(body, user), { status: 201 });
});

/** POST /api/stock/adjustments — correct a balance with a reason (admin only) */
export const createAdjustmentRoute = withAuth("stock.adjust", async (request, { user }) => {
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createAdjustment(body, user), { status: 201 });
});