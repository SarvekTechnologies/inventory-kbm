/**
 * Pure TypeScript contracts, lifecycle helpers, retry math, and display state
 * mappings shared between the browser Upload Manager and backend Route Handlers.
 */

export const SLIP_UPLOAD_STATUSES = [
  "QUEUED",
  "UPLOADING",
  "STORED",
  "REGISTERED",
  "COMPLETED",
  "FAILED",
  "PAUSED",
  "NEEDS_ATTENTION",
] as const;

export type SlipUploadLifecycleStatus = (typeof SLIP_UPLOAD_STATUSES)[number];

/** Derived UI status shown in the persistent upload status panel. */
export type SlipUploadDisplayState =
  | "UPLOADING"
  | "WAITING_FOR_INTERNET"
  | "PAUSED"
  | "RETRYING"
  | "FAILED"
  | "COMPLETED"
  | "NEEDS_ATTENTION";

export type SlipUploadErrorCode =
  | "NETWORK"
  | "OFFLINE"
  | "AUTH_EXPIRED"
  | "DUPLICATE_SLIP"
  | "STORAGE_UNVERIFIED"
  | "VALIDATION"
  | "CONFLICT"
  | "CANCELLED"
  | "UNKNOWN";

export const MAX_UPLOAD_RETRY_ATTEMPTS = 6;
export const BASE_RETRY_DELAY_MS = 1_500;
export const MAX_RETRY_DELAY_MS = 45_000;
export const MAX_CONCURRENT_SLIP_UPLOADS = 2;
/** Supabase Storage TUS requires 6 MiB chunks for resumable multipart uploads. */
export const SUPABASE_TUS_CHUNK_BYTES = 6 * 1024 * 1024;

export interface SlipUploadFileInitPayload {
  fileIndex: number;
  fileType: "image" | "pdf";
  mimeType: string;
  originalName: string;
  originalSize: number;
  uploadSize: number;
  checksumSha256: string;
  hasPreview: boolean;
}

export interface ServerUploadFileSnapshot {
  id: string;
  file_index: number;
  storage_path: string;
  preview_path: string | null;
  file_type: "image" | "pdf";
  mime_type: string;
  original_name: string;
  original_size: number;
  upload_size: number;
  checksum_sha256: string;
  upload_status: SlipUploadLifecycleStatus;
  bytes_uploaded: number;
  tus_upload_url: string | null;
  error_message: string | null;
  stored_in_storage?: boolean;
  preview_in_storage?: boolean;
}

export interface ServerUploadSnapshot {
  id: string;
  slip_no: string;
  status: string;
  upload_status: SlipUploadLifecycleStatus | null;
  idempotency_key: string | null;
  content_fingerprint: string | null;
  version: number;
  upload_error: string | null;
  attachment_path: string | null;
  extra_attachment_paths: string[];
  preview_paths: string[];
  already_exists?: boolean;
  files: ServerUploadFileSnapshot[];
}

export interface CompleteUploadResponse {
  id: string;
  slip_no: string;
  status: string;
  upload_status: SlipUploadLifecycleStatus;
  version: number;
  already_completed: boolean;
}

export interface DuplicateCheckResponse {
  duplicate: boolean;
  slip_id?: string;
  slip_no?: string;
  status?: string;
  upload_status?: SlipUploadLifecycleStatus | null;
  created_at?: string;
}

/**
 * Exponential backoff with bounded jitter so multiple tabs/devices don't
 * thundering-herd on reconnect.
 */
export function computeRetryDelayMs(retryCount: number, jitterRandom = Math.random()): number {
  const attempt = Math.max(0, Math.floor(retryCount));
  const exp = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * Math.pow(2, attempt));
  const clampedRandom = Math.max(0, Math.min(1, jitterRandom));
  const jitter = exp * 0.2 * clampedRandom;
  return Math.round(exp + jitter);
}

/**
 * Builds a deterministic fingerprint from ordered per-file SHA-256 checksums.
 * Used to detect accidental duplicate uploads of identical slip files.
 */
export function buildContentFingerprint(checksums: readonly string[]): string {
  return checksums.map((c) => c.trim().toLowerCase()).join(":");
}

/**
 * Maps internal lifecycle + network + retry timer into the exact user-facing
 * Upload Status Panel state.
 */
export function resolveUploadDisplayState(params: {
  status: SlipUploadLifecycleStatus;
  online: boolean;
  nextRetryAt: number | null;
  retryCount: number;
}): SlipUploadDisplayState {
  const { status, online, nextRetryAt, retryCount } = params;
  if (status === "COMPLETED") return "COMPLETED";
  if (status === "PAUSED") return "PAUSED";
  if (status === "NEEDS_ATTENTION") return "NEEDS_ATTENTION";
  if (status === "FAILED") return "FAILED";
  if (!online) return "WAITING_FOR_INTERNET";
  if (status === "QUEUED" && (nextRetryAt !== null || retryCount > 0)) return "RETRYING";
  return "UPLOADING";
}

export const UPLOAD_DISPLAY_META: Record<
  SlipUploadDisplayState,
  { label: string; tone: "neutral" | "info" | "success" | "danger" | "warning" }
> = {
  UPLOADING: { label: "Uploading", tone: "info" },
  WAITING_FOR_INTERNET: { label: "Waiting for internet", tone: "warning" },
  PAUSED: { label: "Paused", tone: "neutral" },
  RETRYING: { label: "Retrying", tone: "warning" },
  FAILED: { label: "Failed", tone: "danger" },
  COMPLETED: { label: "Successfully uploaded", tone: "success" },
  NEEDS_ATTENTION: { label: "Needs attention", tone: "danger" },
};

/** Computes overall byte upload percentage (0..100), clamped safely. */
export function computeOverallProgressPct(uploadedBytes: number, totalBytes: number, status?: SlipUploadLifecycleStatus): number {
  if (status === "COMPLETED") return 100;
  if (totalBytes <= 0) return 0;
  const raw = Math.round((Math.max(0, uploadedBytes) / totalBytes) * 100);
  if (status === "STORED" || status === "REGISTERED") return Math.max(99, Math.min(99, raw));
  return Math.max(0, Math.min(99, raw));
}

/** Human-readable file size (KB / MB). */
export function formatFileBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
