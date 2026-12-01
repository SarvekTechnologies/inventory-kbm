import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import {
  createProduct,
  // deleteProductImage,
  // registerProductImage,
  // setPrimaryProductImage,
  updateProduct,
} from "@/backend/products/service";
// import { IMAGE_ID } from "@/shared/products";

/** Product endpoints — all admin-only (`products.manage`). */

const ID = /^[A-Za-z0-9]{1,64}$/;
const anyObject = z.record(z.string(), z.unknown());

function productId(id: string): string {
  if (!ID.test(id)) throw new ApiError(404, "not-found", "Product not found.");
  return id;
}

// function imageId(id: string): string {
//   if (!IMAGE_ID.test(id)) throw new ApiError(404, "not-found", "Image not found.");
//   return id;
// }

/** POST /api/products */
export const createProductRoute = withAuth("products.manage", async (request, { user }) => {
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await createProduct(body, user), { status: 201 });
});

/** PATCH /api/products/{id} */
export const updateProductRoute = withAuth<{ id: string }>("products.manage", async (request, { user, params }) => {
  const { id } = await params;
  const body = await parseJson(request, anyObject);
  return NextResponse.json(await updateProduct(productId(id), body, user));
});

/** POST /api/products/{id}/images — disabled (Cloud Storage commented out) */
export const addProductImageRoute = withAuth<{ id: string }>("products.manage", async () => {
  throw new ApiError(501, "storage-disabled", "Product image uploads are disabled (Cloud Storage is not enabled).");
  // const { id } = await params;
  // const body = await parseJson(request, anyObject);
  // return NextResponse.json(await registerProductImage(productId(id), body, user), { status: 201 });
});

/** PATCH /api/products/{id}/images/{imageId} — disabled (Cloud Storage commented out) */
export const updateProductImageRoute = withAuth<{ id: string; imageId: string }>(
  "products.manage",
  async () => {
    throw new ApiError(501, "storage-disabled", "Product image uploads are disabled (Cloud Storage is not enabled).");
    // const { id, imageId: img } = await params;
    // await parseJson(request, z.object({ isPrimary: z.literal(true) }));
    // await setPrimaryProductImage(productId(id), imageId(img), user);
    // return NextResponse.json({ ok: true });
  },
);

/** DELETE /api/products/{id}/images/{imageId} — disabled (Cloud Storage commented out) */
export const deleteProductImageRoute = withAuth<{ id: string; imageId: string }>(
  "products.manage",
  async () => {
    throw new ApiError(501, "storage-disabled", "Product image uploads are disabled (Cloud Storage is not enabled).");
    // const { id, imageId: img } = await params;
    // await deleteProductImage(productId(id), imageId(img), user);
    // return NextResponse.json({ ok: true });
  },
);
