"use client";

import { assertOnline, toClientError, unwrap } from "@/frontend/lib/db-errors";
import { resizeImage } from "@/frontend/lib/image-resize";
import { getSupabase } from "@/frontend/lib/supabase";
import { BUCKETS, publicStorageUrl } from "@/shared/supabase-config";

/**
 * Product photos live in the `product-images` bucket; the database keeps
 * only the path. Each photo is stored twice: a full-size copy (max 1200 px)
 * and a small thumbnail (max 320 px) for lists, so lists never download
 * full-size photos.
 */
const FULL_SIDE = 1200;
const THUMB_SIDE = 320;

export function thumbPath(imagePath: string): string {
  return imagePath.replace(/\.webp$/, "-thumb.webp");
}

export function productImageUrl(imagePath: string | null | undefined, size: "thumb" | "full" = "thumb"): string | null {
  if (!imagePath) return null;
  return publicStorageUrl(BUCKETS.productImages, size === "thumb" ? thumbPath(imagePath) : imagePath);
}

/** Most extra photos per tile (besides the main one); the database enforces it too. */
export const MAX_EXTRA_PRODUCT_PHOTOS = 8;

/** Resizes and stores one photo (full size + thumbnail). Returns its path. */
async function storeProductImage(productId: string, file: File): Promise<string> {
  const supabase = getSupabase();
  const [full, thumb] = await Promise.all([resizeImage(file, FULL_SIDE), resizeImage(file, THUMB_SIDE, 0.75)]);
  const path = `products/${productId}/${crypto.randomUUID()}.webp`;
  const bucket = supabase.storage.from(BUCKETS.productImages);
  const options = { contentType: "image/webp", cacheControl: "31536000", upsert: false };
  const up1 = await bucket.upload(path, full, options);
  if (up1.error) throw toClientError({ message: up1.error.message, code: "storage" });
  const up2 = await bucket.upload(thumbPath(path), thumb, options);
  if (up2.error) {
    await bucket.remove([path]);
    throw toClientError({ message: up2.error.message, code: "storage" });
  }
  return path;
}

async function removeStored(paths: string[]) {
  if (!paths.length) return;
  // Files no longer referenced; removing them is best-effort.
  await getSupabase()
    .storage.from(BUCKETS.productImages)
    .remove(paths.flatMap((p) => [p, thumbPath(p)]))
    .catch(() => undefined);
}

async function readPhotos(productId: string): Promise<{ main: string | null; extra: string[] }> {
  const row = unwrap(await getSupabase().from("products").select("image_path, photo_paths").eq("id", productId).single());
  return { main: row.image_path, extra: row.photo_paths ?? [] };
}

async function savePhotos(productId: string, main: string | null, extra: string[]) {
  const saved = await getSupabase().from("products").update({ image_path: main, photo_paths: extra }).eq("id", productId).select("id").single();
  if (saved.error) throw toClientError(saved.error);
}

/** Uploads (or replaces) a product's main photo. Admin only (enforced by Storage policies). */
export async function uploadProductPhoto(productId: string, file: File): Promise<string> {
  assertOnline();
  const path = await storeProductImage(productId, file);
  const { main, extra } = await readPhotos(productId);
  try {
    await savePhotos(productId, path, extra);
  } catch (err) {
    await removeStored([path]);
    throw err;
  }
  if (main) await removeStored([main]);
  return path;
}

/**
 * Adds several photos. With no main photo yet, the first one becomes the
 * main photo; the rest are extra photos (up to MAX_EXTRA_PRODUCT_PHOTOS).
 */
export async function addProductPhotos(productId: string, files: File[]): Promise<number> {
  assertOnline();
  const current = await readPhotos(productId);
  const room = (current.main ? 0 : 1) + MAX_EXTRA_PRODUCT_PHOTOS - current.extra.length;
  if (room <= 0) throw toClientError({ code: "P0001", hint: "too-many", message: `A tile can have at most ${MAX_EXTRA_PRODUCT_PHOTOS + 1} photos. Remove one first.` });
  const stored: string[] = [];
  try {
    for (const f of files.slice(0, room)) stored.push(await storeProductImage(productId, f));
    const latest = await readPhotos(productId);
    const main = latest.main ?? stored[0] ?? null;
    const extra = [...latest.extra, ...stored.filter((p) => p !== main)].slice(0, MAX_EXTRA_PRODUCT_PHOTOS);
    await savePhotos(productId, main, extra);
    await removeStored(stored.filter((p) => p !== main && !extra.includes(p)));
  } catch (err) {
    await removeStored(stored);
    throw err;
  }
  return stored.length;
}

/** Removes one photo. Removing the main photo makes the next one the main photo. */
export async function removeProductPhoto(productId: string, path: string): Promise<void> {
  assertOnline();
  const { main, extra } = await readPhotos(productId);
  if (path === main) await savePhotos(productId, extra[0] ?? null, extra.slice(1));
  else await savePhotos(productId, main, extra.filter((p) => p !== path));
  await removeStored([path]);
}

/** Makes an extra photo the main one (the old main photo becomes an extra). */
export async function makeMainProductPhoto(productId: string, path: string): Promise<void> {
  assertOnline();
  const { main, extra } = await readPhotos(productId);
  if (path === main || !extra.includes(path)) return;
  await savePhotos(productId, path, [...(main ? [main] : []), ...extra.filter((p) => p !== path)]);
}
