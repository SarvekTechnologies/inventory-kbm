"use client";

import {
  attachmentKind,
  MAX_SLIP_IMAGE_RAW_BYTES,
  MAX_SLIP_PDF_BYTES,
  MAX_SLIP_UPLOAD_IMAGE_BYTES,
  normalizeAttachmentMime,
} from "@/shared/slips";

/**
 * High-readability image sizing for paper loading slips (printed tile codes +
 * handwritten quantities) plus tiny preview thumbnails for fast lists.
 */
export const SLIP_IMAGE_MAX_SIDE = 2048;
export const SLIP_IMAGE_PRESERVE_MAX_BYTES = 500 * 1024;
export const SLIP_IMAGE_QUALITY = 0.86;
export const SLIP_IMAGE_FALLBACK_QUALITY = 0.76;
export const SLIP_PREVIEW_MAX_SIDE = 360;
export const SLIP_PREVIEW_QUALITY = 0.72;

export interface PreparedSlipMedia {
  fileType: "image" | "pdf";
  originalName: string;
  originalSize: number;
  originalMimeType: string;
  uploadBlob: Blob;
  uploadSize: number;
  uploadMimeType: string;
  previewBlob: Blob | null;
  checksumSha256: string;
  exifOrientation: number;
  preservedOriginal: boolean;
}

/** Computes lowercase hex SHA-256 checksum of a Blob/File. */
export async function computeSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Reads the JPEG EXIF IFD0 Orientation tag (0x0112) from the first 64 KB.
 * Returns 1 when not a JPEG or when no orientation tag is found.
 */
export function parseJpegExifOrientation(buffer: ArrayBuffer): number {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) return 1;

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffda || marker === 0xffd9) break; // SOS / EOI
    if ((marker & 0xff00) !== 0xff00) break;

    const segmentLen = view.getUint16(offset, false);
    if (segmentLen < 2 || offset + segmentLen > view.byteLength) break;

    if (marker === 0xffe1 && segmentLen >= 16) {
      // Check "Exif\0\0"
      if (
        view.getUint32(offset + 2, false) === 0x45786966 &&
        view.getUint16(offset + 6, false) === 0x0000
      ) {
        const tiffStart = offset + 8;
        if (tiffStart + 8 > view.byteLength) return 1;
        const byteOrder = view.getUint16(tiffStart, false);
        const littleEndian = byteOrder === 0x4949;
        if (!littleEndian && byteOrder !== 0x4d4d) return 1;
        if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) return 1;

        const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + ifdOffset;
        if (ifdStart + 2 > view.byteLength) return 1;

        const entries = view.getUint16(ifdStart, littleEndian);
        for (let i = 0; i < entries; i++) {
          const entryOffset = ifdStart + 2 + i * 12;
          if (entryOffset + 12 > view.byteLength) break;
          const tag = view.getUint16(entryOffset, littleEndian);
          if (tag === 0x0112) {
            const orientation = view.getUint16(entryOffset + 8, littleEndian);
            return orientation >= 1 && orientation <= 8 ? orientation : 1;
          }
        }
        return 1;
      }
    }

    offset += segmentLen;
  }
  return 1;
}

interface DecodedImage {
  width: number;
  height: number;
  drawTo: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  close: () => void;
}

async function decodeImageUpright(file: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        close: () => bitmap.close(),
      };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return {
          width: bitmap.width,
          height: bitmap.height,
          drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          close: () => bitmap.close(),
        };
      } catch {
        // Fallback to HTMLImageElement below
      }
    }
  }

  return await new Promise<DecodedImage>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        close: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This photo could not be read. Try a JPG, PNG or WebP."));
    };
    img.src = url;
  });
}

async function encodeCanvas(
  decoded: DecodedImage,
  maxSide: number,
  quality: number,
  preferredMime: "image/webp" | "image/jpeg" = "image/webp",
): Promise<{ blob: Blob; mimeType: "image/webp" | "image/jpeg" }> {
  const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height));
  const width = Math.max(1, Math.round(decoded.width * scale));
  const height = Math.max(1, Math.round(decoded.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare photos for upload.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  decoded.drawTo(ctx, width, height);

  const primary = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, preferredMime, quality));
  if (primary && (primary.type === preferredMime || preferredMime === "image/jpeg")) {
    return { blob: primary, mimeType: preferredMime };
  }
  const fallback = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!fallback) throw new Error("This photo could not be prepared for upload.");
  return { blob: fallback, mimeType: "image/jpeg" };
}

/**
 * Validates raw file type and pre-optimization size.
 */
export function validateRawSlipFile(file: File): { fileType: "image" | "pdf"; mimeType: string } {
  const kind = attachmentKind(file.type, file.name);
  if (!kind) {
    throw new Error(`${file.name}: upload a photo (JPG, PNG, WebP) or a PDF.`);
  }
  if (file.size <= 0) {
    throw new Error(`${file.name} is empty.`);
  }
  if (kind === "pdf" && file.size > MAX_SLIP_PDF_BYTES) {
    throw new Error(`${file.name} is larger than 50 MB.`);
  }
  if (kind === "image" && file.size > MAX_SLIP_IMAGE_RAW_BYTES) {
    throw new Error(`${file.name} is larger than 50 MB.`);
  }
  return { fileType: kind, mimeType: normalizeAttachmentMime(file.type, file.name) };
}

/**
 * Optimizes an image or leaves a PDF untouched:
 * - PDFs: preserved untouched, SHA-256 checksum computed.
 * - Images: EXIF orientation corrected, oversized images compressed cleanly while
 *   keeping printed/handwritten details crisp (max 2048 px), small upright images
 *   preserved untouched, and a separate ~360 px WebP preview generated.
 */
export async function prepareSlipMedia(file: File): Promise<PreparedSlipMedia> {
  const { fileType, mimeType } = validateRawSlipFile(file);
  const checksumSha256 = await computeSha256Hex(file);

  if (fileType === "pdf") {
    return {
      fileType: "pdf",
      originalName: file.name || "slip.pdf",
      originalSize: file.size,
      originalMimeType: "application/pdf",
      uploadBlob: file,
      uploadSize: file.size,
      uploadMimeType: "application/pdf",
      previewBlob: null,
      checksumSha256,
      exifOrientation: 1,
      preservedOriginal: true,
    };
  }

  let exifOrientation = 1;
  if (mimeType === "image/jpeg") {
    const headerBuf = await file.slice(0, 65536).arrayBuffer();
    exifOrientation = parseJpegExifOrientation(headerBuf);
  }

  const decoded = await decodeImageUpright(file);
  try {
    const preview = await encodeCanvas(decoded, SLIP_PREVIEW_MAX_SIDE, SLIP_PREVIEW_QUALITY, "image/webp");
    const longSide = Math.max(decoded.width, decoded.height);

    // Preserve original file when already upright, within max dimensions, and reasonably compact.
    if (
      exifOrientation === 1 &&
      longSide <= SLIP_IMAGE_MAX_SIDE &&
      file.size <= SLIP_IMAGE_PRESERVE_MAX_BYTES &&
      (mimeType === "image/jpeg" || mimeType === "image/png" || mimeType === "image/webp")
    ) {
      return {
        fileType: "image",
        originalName: file.name || "slip.jpg",
        originalSize: file.size,
        originalMimeType: mimeType,
        uploadBlob: file,
        uploadSize: file.size,
        uploadMimeType: mimeType,
        previewBlob: preview.blob,
        checksumSha256,
        exifOrientation,
        preservedOriginal: true,
      };
    }

    let encoded = await encodeCanvas(decoded, SLIP_IMAGE_MAX_SIDE, SLIP_IMAGE_QUALITY, "image/webp");
    if (encoded.blob.size > 4 * 1024 * 1024) {
      encoded = await encodeCanvas(decoded, SLIP_IMAGE_MAX_SIDE, SLIP_IMAGE_FALLBACK_QUALITY, encoded.mimeType);
    }

    // If re-encoding wasn't needed for rotation and didn't reduce size, keep original.
    if (
      exifOrientation === 1 &&
      longSide <= SLIP_IMAGE_MAX_SIDE &&
      encoded.blob.size >= file.size &&
      file.size <= MAX_SLIP_UPLOAD_IMAGE_BYTES
    ) {
      return {
        fileType: "image",
        originalName: file.name || "slip.jpg",
        originalSize: file.size,
        originalMimeType: mimeType,
        uploadBlob: file,
        uploadSize: file.size,
        uploadMimeType: mimeType,
        previewBlob: preview.blob,
        checksumSha256,
        exifOrientation,
        preservedOriginal: true,
      };
    }

    if (encoded.blob.size > MAX_SLIP_UPLOAD_IMAGE_BYTES) {
      throw new Error(`${file.name} is still too large after compression. Try a clearer crop.`);
    }

    return {
      fileType: "image",
      originalName: file.name || "slip.jpg",
      originalSize: file.size,
      originalMimeType: mimeType,
      uploadBlob: encoded.blob,
      uploadSize: encoded.blob.size,
      uploadMimeType: encoded.mimeType,
      previewBlob: preview.blob,
      checksumSha256,
      exifOrientation,
      preservedOriginal: false,
    };
  } finally {
    decoded.close();
  }
}
