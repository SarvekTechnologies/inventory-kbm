import "server-only";
import { ApiError } from "@/backend/http/guard";
import { fromDbError } from "@/backend/supabase/errors";
import type { ServerSupabase } from "@/backend/supabase/server";
import type {
  CompleteUploadResponse,
  DuplicateCheckResponse,
  ServerUploadSnapshot,
  SlipUploadFileInitPayload,
  SlipUploadLifecycleStatus,
} from "@/shared/slip-uploads";
import { BUCKETS } from "@/shared/supabase-config";

export interface InitSlipUploadInput {
  slipId: string;
  idempotencyKey: string;
  customerName?: string;
  vehicleNo?: string;
  notes?: string;
  contentFingerprint?: string;
  allowDuplicate?: boolean;
  files: SlipUploadFileInitPayload[];
}

export interface UpdateUploadStateInput {
  uploadStatus: "QUEUED" | "UPLOADING" | "PAUSED" | "FAILED" | "NEEDS_ATTENTION";
  error?: string;
  files?: {
    fileIndex: number;
    uploadStatus?: "QUEUED" | "UPLOADING" | "PAUSED" | "FAILED" | "NEEDS_ATTENTION";
    bytesUploaded?: number;
    tusUploadUrl?: string;
    errorMessage?: string | null;
  }[];
}

export async function checkDuplicateSlip(
  supabase: ServerSupabase,
  contentFingerprint: string,
): Promise<DuplicateCheckResponse> {
  const { data, error } = await supabase.rpc("check_duplicate_slip", {
    p_content_fingerprint: contentFingerprint,
  });
  if (error) throw fromDbError(error);
  return data as unknown as DuplicateCheckResponse;
}

export async function initSlipUpload(
  supabase: ServerSupabase,
  input: InitSlipUploadInput,
): Promise<ServerUploadSnapshot> {
  const filesJson = input.files.map((f) => ({
    file_index: f.fileIndex,
    file_type: f.fileType,
    mime_type: f.mimeType,
    original_name: f.originalName,
    original_size: f.originalSize,
    upload_size: f.uploadSize,
    checksum_sha256: f.checksumSha256,
    has_preview: f.hasPreview,
  }));

  const { data, error } = await supabase.rpc("init_slip_upload", {
    p_slip_id: input.slipId,
    p_idempotency_key: input.idempotencyKey,
    p_files: filesJson as unknown as never,
    p_customer_name: input.customerName || undefined,
    p_vehicle_no: input.vehicleNo || undefined,
    p_notes: input.notes || undefined,
    p_content_fingerprint: input.contentFingerprint || undefined,
    p_allow_duplicate: Boolean(input.allowDuplicate),
  });
  if (error) throw fromDbError(error);
  return data as unknown as ServerUploadSnapshot;
}

export async function updateSlipUploadState(
  supabase: ServerSupabase,
  slipId: string,
  input: UpdateUploadStateInput,
): Promise<ServerUploadSnapshot> {
  const fileUpdates = input.files?.map((f) => ({
    file_index: f.fileIndex,
    ...(f.uploadStatus ? { upload_status: f.uploadStatus } : {}),
    ...(typeof f.bytesUploaded === "number" ? { bytes_uploaded: f.bytesUploaded } : {}),
    ...(f.tusUploadUrl ? { tus_upload_url: f.tusUploadUrl } : {}),
    ...(f.errorMessage !== undefined ? { error_message: f.errorMessage } : {}),
  }));

  const { data, error } = await supabase.rpc("update_slip_upload_state", {
    p_slip_id: slipId,
    p_upload_status: input.uploadStatus,
    p_error: input.error,
    p_file_updates: fileUpdates ? (fileUpdates as unknown as never) : undefined,
  });
  if (error) throw fromDbError(error);
  return data as unknown as ServerUploadSnapshot;
}

/**
 * Verifies every reserved storage object actually exists in Supabase Storage
 * with the expected byte size BEFORE marking the slip STORED and registering it
 * as a submitted loading slip. Completely idempotent.
 */
export async function completeSlipUpload(
  supabase: ServerSupabase,
  slipId: string,
  idempotencyKey?: string,
): Promise<CompleteUploadResponse> {
  const { data: slip, error: slipErr } = await supabase
    .from("loading_slips")
    .select("id, slip_no, status, upload_status, idempotency_key, version")
    .eq("id", slipId)
    .maybeSingle();

  if (slipErr) throw fromDbError(slipErr);
  if (!slip) throw new ApiError(404, "not-found", "Slip upload record not found.");

  if (slip.upload_status === "COMPLETED" && slip.status !== "uploading") {
    return {
      id: slip.id,
      slip_no: slip.slip_no,
      status: slip.status,
      upload_status: "COMPLETED" satisfies SlipUploadLifecycleStatus,
      version: slip.version,
      already_completed: true,
    };
  }

  const { data: files, error: filesErr } = await supabase
    .from("slip_upload_files")
    .select("file_index, storage_path, original_name, upload_size")
    .eq("slip_id", slipId)
    .order("file_index", { ascending: true });

  if (filesErr) throw fromDbError(filesErr);
  if (!files?.length) {
    throw new ApiError(400, "bad-attachment", "No files registered for this slip upload.");
  }

  const bucket = supabase.storage.from(BUCKETS.slipUploads);
  for (const f of files) {
    const { data: info, error: infoErr } = await bucket.info(f.storage_path);
    if (infoErr || !info) {
      throw new ApiError(
        409,
        "storage-unverified",
        `File ${f.file_index + 1} (${f.original_name}) was not found in storage yet.`,
        { missing_index: f.file_index, storage_path: f.storage_path },
      );
    }
    if (typeof info.size === "number" && info.size !== f.upload_size) {
      throw new ApiError(
        409,
        "storage-unverified",
        `File ${f.file_index + 1} (${f.original_name}) upload looks incomplete (${info.size} of ${f.upload_size} bytes).`,
        { mismatch_index: f.file_index, expected: f.upload_size, actual: info.size },
      );
    }
  }

  const { error: storedErr } = await supabase.rpc("mark_slip_upload_stored", {
    p_slip_id: slipId,
    p_clear_missing_previews: true,
  });
  if (storedErr) throw fromDbError(storedErr);

  const { data: done, error: doneErr } = await supabase.rpc("complete_slip_upload", {
    p_slip_id: slipId,
    p_idempotency_key: idempotencyKey || undefined,
  });
  if (doneErr) throw fromDbError(doneErr);

  return done as unknown as CompleteUploadResponse;
}

export async function reconcileSlipUploads(
  supabase: ServerSupabase,
  slipIds?: string[],
): Promise<ServerUploadSnapshot[]> {
  const { data, error } = await supabase.rpc("reconcile_slip_uploads", {
    p_slip_ids: slipIds?.length ? slipIds : undefined,
  });
  if (error) throw fromDbError(error);
  return (data as unknown as ServerUploadSnapshot[] | null) ?? [];
}

export async function cancelSlipUpload(
  supabase: ServerSupabase,
  slipId: string,
): Promise<{ id: string; slip_no: string; status: string; version: number }> {
  const { data: slip, error: slipErr } = await supabase
    .from("loading_slips")
    .select("id, version, status")
    .eq("id", slipId)
    .maybeSingle();

  if (slipErr) throw fromDbError(slipErr);
  if (!slip) throw new ApiError(404, "not-found", "Slip upload record not found.");

  const { data, error } = await supabase.rpc("cancel_slip", {
    p_slip_id: slipId,
    p_version: slip.version,
  });
  if (error) throw fromDbError(error);
  return data as unknown as { id: string; slip_no: string; status: string; version: number };
}
