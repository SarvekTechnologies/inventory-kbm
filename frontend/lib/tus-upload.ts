"use client";

import { SUPABASE_TUS_CHUNK_BYTES } from "@/shared/slip-uploads";

export type TusErrorKind =
  | "ABORTED"
  | "AUTH_EXPIRED"
  | "NETWORK"
  | "CONFLICT"
  | "SESSION_EXPIRED"
  | "SERVER";

export class TusUploadError extends Error {
  constructor(
    readonly kind: TusErrorKind,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "TusUploadError";
  }
}

export interface TusRequestInit {
  method: "POST" | "HEAD" | "PATCH";
  url: string;
  headers: Record<string, string>;
  body?: Blob;
  signal: AbortSignal;
  onUploadProgress?: (loadedBytes: number) => void;
}

export interface TusResponse {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
}

export type TusTransport = (req: TusRequestInit) => Promise<TusResponse>;

function toBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function buildTusMetadata(meta: Record<string, string>): string {
  return Object.entries(meta)
    .filter(([, v]) => v.length > 0)
    .map(([k, v]) => `${k} ${toBase64Utf8(v)}`)
    .join(",");
}

function parseHeaderMap(rawHeaders: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of rawHeaders.trim().split(/[\r\n]+/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    map[key] = val;
  }
  return map;
}

function isJwtAuthFailure(status: number, bodyText: string): boolean {
  if (status === 401) return true;
  if ((status === 400 || status === 403) && /jwt|expired|invalidjwt|token|unauthorized/i.test(bodyText)) {
    return true;
  }
  return false;
}

/**
 * Browser transport using XMLHttpRequest so PATCH chunks report real-time
 * byte-level upload progress (vital on slow mobile internet for large PDFs).
 */
export const browserTusTransport: TusTransport = (req) => {
  return new Promise<TusResponse>((resolve, reject) => {
    if (req.signal.aborted) {
      reject(new TusUploadError("ABORTED", "Upload paused."));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open(req.method, req.url, true);

    for (const [key, value] of Object.entries(req.headers)) {
      xhr.setRequestHeader(key, value);
    }

    const onAbort = () => {
      xhr.abort();
    };
    req.signal.addEventListener("abort", onAbort, { once: true });

    if (req.onUploadProgress && xhr.upload) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable || ev.loaded > 0) {
          req.onUploadProgress?.(ev.loaded);
        }
      };
    }

    xhr.onload = () => {
      req.signal.removeEventListener("abort", onAbort);
      resolve({
        status: xhr.status,
        headers: parseHeaderMap(xhr.getAllResponseHeaders()),
        bodyText: xhr.responseText ?? "",
      });
    };

    xhr.onerror = () => {
      req.signal.removeEventListener("abort", onAbort);
      reject(new TusUploadError("NETWORK", "Network error during file upload."));
    };

    xhr.ontimeout = () => {
      req.signal.removeEventListener("abort", onAbort);
      reject(new TusUploadError("NETWORK", "Upload timed out. Will resume automatically."));
    };

    xhr.onabort = () => {
      req.signal.removeEventListener("abort", onAbort);
      reject(new TusUploadError("ABORTED", "Upload paused."));
    };

    xhr.send(req.body ?? null);
  });
};

export interface UploadResumableOptions {
  endpoint: string;
  bucketName: string;
  objectName: string;
  contentType: string;
  file: Blob;
  apikey: string;
  existingUploadUrl: string | null;
  chunkSize?: number;
  signal: AbortSignal;
  getAccessToken: () => Promise<string | null>;
  refreshAccessToken: () => Promise<string | null>;
  onSessionCreated?: (uploadUrl: string) => void | Promise<void>;
  onProgress?: (bytesUploaded: number, totalBytes: number) => void;
  onChunkCommitted?: (offset: number, totalBytes: number) => void | Promise<void>;
  onAlreadyExists?: () => Promise<boolean>;
  transport?: TusTransport;
}

export interface UploadResumableResult {
  uploadUrl: string;
  bytesUploaded: number;
  alreadyStored: boolean;
}

/**
 * Spec-compliant TUS v1.0.0 resumable uploader tuned for Supabase Storage:
 * - Uses 6 MiB chunks (Supabase Storage's required TUS chunk size)
 * - Never sends x-upsert: true (never overwrites existing files)
 * - Discovers server byte offset with HEAD when resuming after refresh/drop
 * - Refreshes expired JWT mid-upload and retries without losing uploaded bytes
 */
export async function uploadFileResumable(opts: UploadResumableOptions): Promise<UploadResumableResult> {
  const transport = opts.transport ?? browserTusTransport;
  const chunkSize = opts.chunkSize ?? SUPABASE_TUS_CHUNK_BYTES;
  const totalBytes = opts.file.size;

  if (totalBytes <= 0) {
    throw new TusUploadError("SERVER", "Cannot upload an empty file.", 400);
  }

  let token = await opts.getAccessToken();
  if (!token) {
    token = await opts.refreshAccessToken();
  }
  if (!token) {
    throw new TusUploadError("AUTH_EXPIRED", "Your session expired. Sign in again to resume upload.", 401);
  }

  const sendWithAuthRetry = async (
    buildReq: (accessToken: string) => TusRequestInit,
  ): Promise<TusResponse> => {
    let res = await transport(buildReq(token!));
    if (isJwtAuthFailure(res.status, res.bodyText)) {
      const refreshed = await opts.refreshAccessToken();
      if (!refreshed) {
        throw new TusUploadError("AUTH_EXPIRED", "Your session expired. Sign in again to resume upload.", res.status);
      }
      token = refreshed;
      res = await transport(buildReq(token));
      if (isJwtAuthFailure(res.status, res.bodyText)) {
        throw new TusUploadError("AUTH_EXPIRED", "Your session expired. Sign in again to resume upload.", res.status);
      }
    }
    return res;
  };

  let uploadUrl = opts.existingUploadUrl;
  let offset = 0;

  // 1. Resume existing TUS session if present.
  if (uploadUrl) {
    const headRes = await sendWithAuthRetry((accessToken) => ({
      method: "HEAD",
      url: uploadUrl!,
      headers: {
        authorization: `Bearer ${accessToken}`,
        apikey: opts.apikey,
        "tus-resumable": "1.0.0",
      },
      signal: opts.signal,
    }));

    if (headRes.status >= 200 && headRes.status < 300) {
      const parsed = Number(headRes.headers["upload-offset"] ?? "0");
      offset = Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, totalBytes) : 0;
      opts.onProgress?.(offset, totalBytes);
      if (offset >= totalBytes) {
        return { uploadUrl, bytesUploaded: totalBytes, alreadyStored: false };
      }
    } else if (headRes.status === 404 || headRes.status === 410 || headRes.status === 412) {
      if (opts.onAlreadyExists && (await opts.onAlreadyExists())) {
        opts.onProgress?.(totalBytes, totalBytes);
        return { uploadUrl, bytesUploaded: totalBytes, alreadyStored: true };
      }
      uploadUrl = null;
      offset = 0;
    } else if (headRes.status >= 500 || headRes.status === 429 || headRes.status === 0) {
      throw new TusUploadError("NETWORK", `Could not resume upload (HTTP ${headRes.status}).`, headRes.status);
    } else {
      throw new TusUploadError("SERVER", headRes.bodyText || `Resume check failed (HTTP ${headRes.status}).`, headRes.status);
    }
  }

  // 2. Create a fresh TUS upload session when needed.
  if (!uploadUrl) {
    const metadata = buildTusMetadata({
      bucketName: opts.bucketName,
      objectName: opts.objectName,
      contentType: opts.contentType,
      cacheControl: "3600",
    });

    const createRes = await sendWithAuthRetry((accessToken) => ({
      method: "POST",
      url: opts.endpoint,
      headers: {
        authorization: `Bearer ${accessToken}`,
        apikey: opts.apikey,
        "tus-resumable": "1.0.0",
        "upload-length": String(totalBytes),
        "upload-metadata": metadata,
        "x-upsert": "false",
      },
      signal: opts.signal,
    }));

    if (createRes.status === 409) {
      if (opts.onAlreadyExists && (await opts.onAlreadyExists())) {
        opts.onProgress?.(totalBytes, totalBytes);
        return { uploadUrl: "", bytesUploaded: totalBytes, alreadyStored: true };
      }
      throw new TusUploadError("CONFLICT", "A file already exists at this storage path.", 409);
    }

    if (createRes.status < 200 || createRes.status >= 300) {
      if (createRes.status >= 500 || createRes.status === 429 || createRes.status === 0) {
        throw new TusUploadError("NETWORK", `Storage server busy (HTTP ${createRes.status}).`, createRes.status);
      }
      throw new TusUploadError("SERVER", createRes.bodyText || `Failed to start upload (HTTP ${createRes.status}).`, createRes.status);
    }

    const location = createRes.headers["location"];
    if (!location) {
      throw new TusUploadError("SERVER", "Storage server did not return a resumable upload location.", createRes.status);
    }
    uploadUrl = new URL(location, opts.endpoint).toString();
    offset = 0;
    await opts.onSessionCreated?.(uploadUrl);
  }

  // 3. Transfer chunks sequentially with live byte progress and 409 offset recovery.
  let offsetSyncAttempts = 0;
  while (offset < totalBytes) {
    if (opts.signal.aborted) {
      throw new TusUploadError("ABORTED", "Upload paused.");
    }

    const chunkEnd = Math.min(offset + chunkSize, totalBytes);
    const chunk = opts.file.slice(offset, chunkEnd);
    const currentOffset = offset;

    const patchRes = await sendWithAuthRetry((accessToken) => ({
      method: "PATCH",
      url: uploadUrl!,
      headers: {
        authorization: `Bearer ${accessToken}`,
        apikey: opts.apikey,
        "tus-resumable": "1.0.0",
        "upload-offset": String(currentOffset),
        "content-type": "application/offset+octet-stream",
      },
      body: chunk,
      signal: opts.signal,
      onUploadProgress: (loaded) => {
        opts.onProgress?.(Math.min(totalBytes, currentOffset + loaded), totalBytes);
      },
    }));

    if (patchRes.status >= 200 && patchRes.status < 300) {
      const serverOffsetRaw = patchRes.headers["upload-offset"];
      const serverOffset = serverOffsetRaw !== undefined ? Number(serverOffsetRaw) : chunkEnd;
      offset = Number.isFinite(serverOffset) && serverOffset >= currentOffset ? Math.min(serverOffset, totalBytes) : chunkEnd;
      offsetSyncAttempts = 0;
      opts.onProgress?.(offset, totalBytes);
      await opts.onChunkCommitted?.(offset, totalBytes);
      continue;
    }

    if (patchRes.status === 409 && offsetSyncAttempts < 3) {
      offsetSyncAttempts += 1;
      const headRes = await sendWithAuthRetry((accessToken) => ({
        method: "HEAD",
        url: uploadUrl!,
        headers: {
          authorization: `Bearer ${accessToken}`,
          apikey: opts.apikey,
          "tus-resumable": "1.0.0",
        },
        signal: opts.signal,
      }));
      if (headRes.status >= 200 && headRes.status < 300) {
        const synced = Number(headRes.headers["upload-offset"] ?? "0");
        if (Number.isFinite(synced) && synced >= 0) {
          offset = Math.min(synced, totalBytes);
          opts.onProgress?.(offset, totalBytes);
          continue;
        }
      }
    }

    if (patchRes.status === 404 || patchRes.status === 410) {
      if (opts.onAlreadyExists && (await opts.onAlreadyExists())) {
        opts.onProgress?.(totalBytes, totalBytes);
        return { uploadUrl, bytesUploaded: totalBytes, alreadyStored: true };
      }
      throw new TusUploadError("SESSION_EXPIRED", "Resumable upload session expired. Retrying.", patchRes.status);
    }

    if (patchRes.status >= 500 || patchRes.status === 429 || patchRes.status === 0) {
      throw new TusUploadError("NETWORK", `Upload interrupted (HTTP ${patchRes.status}).`, patchRes.status);
    }

    throw new TusUploadError("SERVER", patchRes.bodyText || `Upload failed (HTTP ${patchRes.status}).`, patchRes.status);
  }

  return { uploadUrl, bytesUploaded: totalBytes, alreadyStored: false };
}
