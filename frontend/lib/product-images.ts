"use client";

// Cloud Storage disabled (Spark plan): direct browser uploads are commented out.
// import { ref, uploadBytes } from "firebase/storage";
// import { apiFetch } from "@/frontend/lib/api-client";
// import { getClientFirebase } from "@/frontend/lib/firebase";
// import { productImagePaths, type ProductImage } from "@/shared/products";
import type { ProductImage } from "@/shared/products";

/**
 * Product image pipeline (admin only):
 *  1. Resize in the browser → full image (≤ 1600 px) + thumbnail (≤ 400 px),
 *     both WebP. Phone photos of 5–10 MB become a few hundred KB.
 *  2. Upload both straight to Storage (rules: admin, image, ≤ 5 MB).
 *  3. Ask the server to register them; it verifies the files and creates
 *     the URLs. Image bytes never pass through our server or Firestore.
 */

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

// interface Resized {
//   blob: Blob;
//   width: number;
//   height: number;
// }
//
// async function resize(file: Blob, maxSide: number, quality: number): Promise<Resized> {
//   const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
//   try {
//     const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
//     const width = Math.max(1, Math.round(bitmap.width * scale));
//     const height = Math.max(1, Math.round(bitmap.height * scale));
//     const canvas = document.createElement("canvas");
//     canvas.width = width;
//     canvas.height = height;
//     const ctx = canvas.getContext("2d");
//     if (!ctx) throw new Error("Canvas is not available");
//     ctx.drawImage(bitmap, 0, 0, width, height);
//     const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
//     if (!blob || blob.type !== "image/webp") throw new Error("This browser can't encode WebP images");
//     return { blob, width, height };
//   } finally {
//     bitmap.close();
//   }
// }

export function validateImageFile(file: File): string | null {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) return `${file.name}: use a JPEG, PNG or WebP image.`;
  if (file.size > MAX_SOURCE_BYTES) return `${file.name}: larger than 25 MB.`;
  return null;
}

export type UploadStage = "resizing" | "uploading" | "saving";

export async function uploadProductImage(
  _productId: string,
  _file: File,
  _onStage?: (stage: UploadStage) => void,
): Promise<ProductImage> {
  throw new Error("Product photo uploads are disabled (Cloud Storage is not enabled).");
  // const problem = validateImageFile(file);
  // if (problem) throw new Error(problem);
  //
  // onStage?.("resizing");
  // const [full, thumb] = await Promise.all([resize(file, 1600, 0.85), resize(file, 400, 0.8)]);
  // if (full.blob.size > 5 * 1024 * 1024) throw new Error(`${file.name}: still over 5 MB after resizing.`);
  //
  // onStage?.("uploading");
  // const imageId = crypto.randomUUID();
  // const { path, thumbPath } = productImagePaths(productId, imageId);
  // const { storage } = getClientFirebase();
  // const meta = { contentType: "image/webp", cacheControl: "public, max-age=31536000, immutable" };
  // await Promise.all([
  //   uploadBytes(ref(storage, path), full.blob, meta),
  //   uploadBytes(ref(storage, thumbPath), thumb.blob, meta),
  // ]);
  //
  // onStage?.("saving");
  // return apiFetch<ProductImage>(`/api/products/${productId}/images`, {
  //   body: { imageId, width: full.width, height: full.height },
  // });
}
