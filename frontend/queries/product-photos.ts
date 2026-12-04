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

/** Uploads (or replaces) a product's photo. Admin only (enforced by Storage policies). */
export async function uploadProductPhoto(productId: string, file: File): Promise<string> {
  assertOnline();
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

  const previous = unwrap(await supabase.from("products").select("image_path").eq("id", productId).single());
  const saved = await supabase.from("products").update({ image_path: path }).eq("id", productId).select("id").single();
  if (saved.error) {
    await bucket.remove([path, thumbPath(path)]);
    throw toClientError(saved.error);
  }
  // Old files are no longer referenced; removing them is best-effort.
  if (previous.image_path) await bucket.remove([previous.image_path, thumbPath(previous.image_path)]).catch(() => undefined);
  return path;
}
