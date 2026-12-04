"use client";

/**
 * Shrinks a photo in the browser before upload, so phones on slow
 * connections send ~100–300 KB instead of several MB. Output is WebP.
 */
export async function resizeImage(file: File, maxSide: number, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Choose a photo (JPG, PNG or WebP).");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This photo could not be read. Try a JPG or PNG.");
  });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare photos for upload.");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
  if (!blob) throw new Error("This photo could not be prepared for upload.");
  return blob;
}
