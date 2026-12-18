import { describe, expect, it } from "vitest";
import { computeSha256Hex, parseJpegExifOrientation, prepareSlipMedia, validateRawSlipFile } from "./slip-media";

function buildJpegWithExifOrientation(orientation: number, littleEndian = false): ArrayBuffer {
  const buf = new ArrayBuffer(44);
  const view = new DataView(buf);
  view.setUint16(0, 0xffd8, false); // SOI
  view.setUint16(2, 0xffe1, false); // APP1
  view.setUint16(4, 38, false); // segment length
  view.setUint32(6, 0x45786966, false); // "Exif"
  view.setUint16(10, 0x0000, false); // "\0\0"
  // TIFF header starts at offset 12
  view.setUint16(12, littleEndian ? 0x4949 : 0x4d4d, false);
  view.setUint16(14, 0x002a, littleEndian);
  view.setUint32(16, 8, littleEndian); // IFD0 at +8 = byte 20
  view.setUint16(20, 1, littleEndian); // 1 IFD entry at byte 22
  view.setUint16(22, 0x0112, littleEndian); // Orientation tag
  view.setUint16(24, 3, littleEndian); // SHORT
  view.setUint32(26, 1, littleEndian); // count
  view.setUint16(30, orientation, littleEndian); // value
  view.setUint16(42, 0xffd9, false); // EOI
  return buf;
}

describe("slip-media", () => {
  it("parses EXIF orientation tags in both big-endian and little-endian JPEGs", () => {
    expect(parseJpegExifOrientation(buildJpegWithExifOrientation(6, false))).toBe(6);
    expect(parseJpegExifOrientation(buildJpegWithExifOrientation(8, true))).toBe(8);
    expect(parseJpegExifOrientation(buildJpegWithExifOrientation(3, false))).toBe(3);
    expect(parseJpegExifOrientation(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer)).toBe(1);
  });

  it("validates PDFs and images up to 50 MB and rejects unsupported or empty files", () => {
    const pdf = new File([new Uint8Array(1024)], "big.pdf", { type: "application/pdf" });
    expect(validateRawSlipFile(pdf)).toEqual({ fileType: "pdf", mimeType: "application/pdf" });

    const jpgNoMime = new File([new Uint8Array(512)], "photo.JPG", { type: "" });
    expect(validateRawSlipFile(jpgNoMime)).toEqual({ fileType: "image", mimeType: "image/jpeg" });

    const empty = new File([], "empty.pdf", { type: "application/pdf" });
    expect(() => validateRawSlipFile(empty)).toThrow(/empty/i);

    const gif = new File([new Uint8Array(100)], "anim.gif", { type: "image/gif" });
    expect(() => validateRawSlipFile(gif)).toThrow(/photo.*PDF/i);
  });

  it("preserves PDFs untouched without modifying bytes and computes deterministic SHA-256", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const pdf = new File([bytes], "loading-slip.pdf", { type: "application/pdf" });
    const prepared = await prepareSlipMedia(pdf);

    expect(prepared.fileType).toBe("pdf");
    expect(prepared.preservedOriginal).toBe(true);
    expect(prepared.previewBlob).toBeNull();
    expect(prepared.uploadBlob).toBe(pdf);
    expect(prepared.uploadSize).toBe(bytes.length);
    expect(prepared.checksumSha256).toBe(await computeSha256Hex(pdf));
  });
});
