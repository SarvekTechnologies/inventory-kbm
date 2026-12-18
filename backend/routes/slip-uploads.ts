import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, parseJson, withAuth } from "@/backend/http/guard";
import {
  cancelSlipUpload,
  checkDuplicateSlip,
  completeSlipUpload,
  initSlipUpload,
  reconcileSlipUploads,
  updateSlipUploadState,
} from "@/backend/slips/uploads";
import { isUuid } from "@/shared/catalog";
import { MAX_SLIP_FILES, MAX_SLIP_PDF_BYTES } from "@/shared/slips";

const noStore = { headers: { "Cache-Control": "no-store" } };

function requireSlipId(id: string): string {
  if (!isUuid(id)) throw new ApiError(404, "not-found", "Slip not found.");
  return id;
}

const fileInitSchema = z.object({
  fileIndex: z.number().int().min(0).max(MAX_SLIP_FILES - 1),
  fileType: z.enum(["image", "pdf"]),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
  originalName: z.string().trim().min(1).max(255),
  originalSize: z.number().int().positive(),
  uploadSize: z.number().int().positive().max(MAX_SLIP_PDF_BYTES),
  checksumSha256: z.string().regex(/^[0-9a-f]{64}$/i, "Invalid SHA-256 checksum"),
  hasPreview: z.boolean(),
});

const initSchema = z.object({
  slipId: z.string().uuid(),
  idempotencyKey: z.string().trim().min(8).max(128),
  customerName: z.string().max(120).optional(),
  vehicleNo: z.string().max(30).optional(),
  notes: z.string().max(1000).optional(),
  contentFingerprint: z.string().max(128).optional(),
  allowDuplicate: z.boolean().optional(),
  files: z.array(fileInitSchema).min(1).max(MAX_SLIP_FILES),
});

const clientStatusEnum = z.enum(["QUEUED", "UPLOADING", "PAUSED", "FAILED", "NEEDS_ATTENTION"]);

const stateSchema = z.object({
  uploadStatus: clientStatusEnum,
  error: z.string().max(500).optional(),
  files: z
    .array(
      z.object({
        fileIndex: z.number().int().min(0).max(MAX_SLIP_FILES - 1),
        uploadStatus: clientStatusEnum.optional(),
        bytesUploaded: z.number().int().min(0).optional(),
        tusUploadUrl: z.string().max(1000).optional(),
        errorMessage: z.string().max(500).nullable().optional(),
      }),
    )
    .max(MAX_SLIP_FILES)
    .optional(),
});

const completeSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

const duplicateCheckSchema = z.object({
  contentFingerprint: z.string().trim().min(1).max(128),
});

const reconcileSchema = z.object({
  slipIds: z.array(z.string().uuid()).max(50).optional(),
});

/** POST /api/slips/uploads/check-duplicate */
export const checkDuplicateSlipRoute = withAuth("slips.create", async (request, { supabase }) => {
  const body = await parseJson(request, duplicateCheckSchema);
  return NextResponse.json(await checkDuplicateSlip(supabase, body.contentFingerprint), noStore);
});

/** POST /api/slips/uploads/init */
export const initSlipUploadRoute = withAuth("slips.create", async (request, { supabase }) => {
  const body = await parseJson(request, initSchema);
  return NextResponse.json(await initSlipUpload(supabase, body), noStore);
});

/** POST /api/slips/uploads/reconcile */
export const reconcileSlipUploadsRoute = withAuth("slips.create", async (request, { supabase }) => {
  const body = await parseJson(request, reconcileSchema);
  return NextResponse.json({ uploads: await reconcileSlipUploads(supabase, body.slipIds) }, noStore);
});

/** POST /api/slips/uploads/[id]/state */
export const updateSlipUploadStateRoute = withAuth<{ id: string }>(
  "slips.create",
  async (request, { params, supabase }) => {
    const { id } = await params;
    const body = await parseJson(request, stateSchema);
    return NextResponse.json(await updateSlipUploadState(supabase, requireSlipId(id), body), noStore);
  },
);

/** POST /api/slips/uploads/[id]/complete */
export const completeSlipUploadRoute = withAuth<{ id: string }>(
  "slips.create",
  async (request, { params, supabase }) => {
    const { id } = await params;
    const body = await parseJson(request, completeSchema);
    return NextResponse.json(await completeSlipUpload(supabase, requireSlipId(id), body.idempotencyKey), noStore);
  },
);

/** POST /api/slips/uploads/[id]/cancel */
export const cancelSlipUploadRoute = withAuth<{ id: string }>("slips.create", async (_request, { params, supabase }) => {
  const { id } = await params;
  return NextResponse.json(await cancelSlipUpload(supabase, requireSlipId(id)), noStore);
});
