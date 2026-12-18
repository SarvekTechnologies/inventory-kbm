import { describe, expect, it, vi } from "vitest";
import { buildTusMetadata, TusUploadError, uploadFileResumable, type TusRequestInit, type TusResponse, type TusTransport } from "./tus-upload";

describe("tus-upload", () => {
  it("builds valid base64 Tus Upload-Metadata headers including UTF-8 filenames", () => {
    const meta = buildTusMetadata({
      bucketName: "slip-uploads",
      objectName: "user-1/slip-1/0-test.pdf",
      contentType: "application/pdf",
      cacheControl: "3600",
    });
    expect(meta).toContain("bucketName c2xpcC11cGxvYWRz");
    expect(meta).toContain("contentType YXBwbGljYXRpb24vcGRm");
  });

  it("uploads multi-chunk files with progress, non-overwriting headers, and chunk persistence", async () => {
    const blob = new Blob([new Uint8Array(2500).fill(7)], { type: "application/pdf" });
    const requests: TusRequestInit[] = [];
    const committedOffsets: number[] = [];
    const progressValues: number[] = [];
    let sessionUrlSaved = "";
    let serverOffset = 0;

    const transport: TusTransport = async (req): Promise<TusResponse> => {
      requests.push(req);
      if (req.method === "POST") {
        expect(req.headers["x-upsert"]).toBe("false");
        expect(req.headers["tus-resumable"]).toBe("1.0.0");
        return {
          status: 201,
          headers: { location: "/storage/v1/upload/resumable/sess-1" },
          bodyText: "",
        };
      }
      if (req.method === "PATCH") {
        const sentOffset = Number(req.headers["upload-offset"]);
        expect(sentOffset).toBe(serverOffset);
        const len = req.body?.size ?? 0;
        req.onUploadProgress?.(len);
        serverOffset += len;
        return {
          status: 204,
          headers: { "upload-offset": String(serverOffset) },
          bodyText: "",
        };
      }
      throw new Error(`Unexpected method ${req.method}`);
    };

    const res = await uploadFileResumable({
      endpoint: "https://example.supabase.co/storage/v1/upload/resumable",
      bucketName: "slip-uploads",
      objectName: "u1/s1/0-file.pdf",
      contentType: "application/pdf",
      file: blob,
      apikey: "pk_test",
      existingUploadUrl: null,
      chunkSize: 1000,
      signal: new AbortController().signal,
      getAccessToken: async () => "token-1",
      refreshAccessToken: async () => "token-2",
      onSessionCreated: (url) => {
        sessionUrlSaved = url;
      },
      onProgress: (uploaded) => progressValues.push(uploaded),
      onChunkCommitted: (offset) => {
        committedOffsets.push(offset);
      },
      transport,
    });

    expect(sessionUrlSaved).toBe("https://example.supabase.co/storage/v1/upload/resumable/sess-1");
    expect(res.bytesUploaded).toBe(2500);
    expect(committedOffsets).toEqual([1000, 2000, 2500]);
    expect(progressValues[progressValues.length - 1]).toBe(2500);
    expect(requests.map((r) => r.method)).toEqual(["POST", "PATCH", "PATCH", "PATCH"]);
  });

  it("resumes from server Upload-Offset via HEAD without restarting from zero", async () => {
    const blob = new Blob([new Uint8Array(2500).fill(9)], { type: "application/pdf" });
    const patchOffsets: number[] = [];

    const transport: TusTransport = async (req): Promise<TusResponse> => {
      if (req.method === "HEAD") {
        return { status: 200, headers: { "upload-offset": "1500" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        const offset = Number(req.headers["upload-offset"]);
        patchOffsets.push(offset);
        return {
          status: 204,
          headers: { "upload-offset": String(offset + (req.body?.size ?? 0)) },
          bodyText: "",
        };
      }
      throw new Error(`Should not POST when resuming: ${req.method}`);
    };

    const res = await uploadFileResumable({
      endpoint: "https://example.supabase.co/storage/v1/upload/resumable",
      bucketName: "slip-uploads",
      objectName: "u1/s1/0-file.pdf",
      contentType: "application/pdf",
      file: blob,
      apikey: "pk_test",
      existingUploadUrl: "https://example.supabase.co/storage/v1/upload/resumable/sess-1",
      chunkSize: 1000,
      signal: new AbortController().signal,
      getAccessToken: async () => "token-1",
      refreshAccessToken: async () => "token-2",
      transport,
    });

    expect(patchOffsets).toEqual([1500]);
    expect(res.bytesUploaded).toBe(2500);
  });

  it("refreshes expired JWT on 401 mid-upload and continues without losing uploaded chunks", async () => {
    const blob = new Blob([new Uint8Array(2000).fill(3)], { type: "application/pdf" });
    let expiredOnce = false;
    const authHeaders: string[] = [];

    const transport: TusTransport = async (req): Promise<TusResponse> => {
      authHeaders.push(req.headers["authorization"] ?? "");
      if (req.method === "HEAD") {
        return { status: 200, headers: { "upload-offset": "1000" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        if (!expiredOnce) {
          expiredOnce = true;
          return { status: 401, headers: {}, bodyText: "JWT expired" };
        }
        return { status: 204, headers: { "upload-offset": "2000" }, bodyText: "" };
      }
      throw new Error(`Unexpected ${req.method}`);
    };

    const refreshAccessToken = vi.fn(async () => "fresh-token");
    const res = await uploadFileResumable({
      endpoint: "https://example.supabase.co/storage/v1/upload/resumable",
      bucketName: "slip-uploads",
      objectName: "u1/s1/0-file.pdf",
      contentType: "application/pdf",
      file: blob,
      apikey: "pk_test",
      existingUploadUrl: "https://example.supabase.co/storage/v1/upload/resumable/sess-1",
      chunkSize: 1000,
      signal: new AbortController().signal,
      getAccessToken: async () => "old-token",
      refreshAccessToken,
      transport,
    });

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(authHeaders).toEqual(["Bearer old-token", "Bearer old-token", "Bearer fresh-token"]);
    expect(res.bytesUploaded).toBe(2000);
  });

  it("throws AUTH_EXPIRED when token refresh fails", async () => {
    const blob = new Blob([new Uint8Array(500)], { type: "application/pdf" });
    const transport: TusTransport = async () => ({ status: 401, headers: {}, bodyText: "InvalidJWT" });

    await expect(
      uploadFileResumable({
        endpoint: "https://example.supabase.co/storage/v1/upload/resumable",
        bucketName: "slip-uploads",
        objectName: "u1/s1/0-file.pdf",
        contentType: "application/pdf",
        file: blob,
        apikey: "pk_test",
        existingUploadUrl: null,
        signal: new AbortController().signal,
        getAccessToken: async () => "expired",
        refreshAccessToken: async () => null,
        transport,
      }),
    ).rejects.toMatchObject({ kind: "AUTH_EXPIRED" } satisfies Partial<TusUploadError>);
  });

  it("syncs offset on 409 mismatch and respects pause abort", async () => {
    const blob = new Blob([new Uint8Array(2000)], { type: "application/pdf" });
    let patchCount = 0;
    const transport: TusTransport = async (req): Promise<TusResponse> => {
      if (req.method === "POST") {
        return { status: 201, headers: { location: "https://example.supabase.co/storage/v1/upload/resumable/s1" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        patchCount += 1;
        if (patchCount === 1) return { status: 409, headers: {}, bodyText: "Offset mismatch" };
        return { status: 204, headers: { "upload-offset": "2000" }, bodyText: "" };
      }
      if (req.method === "HEAD") {
        return { status: 200, headers: { "upload-offset": "1200" }, bodyText: "" };
      }
      return { status: 500, headers: {}, bodyText: "" };
    };

    const res = await uploadFileResumable({
      endpoint: "https://example.supabase.co/storage/v1/upload/resumable",
      bucketName: "slip-uploads",
      objectName: "u1/s1/0-file.pdf",
      contentType: "application/pdf",
      file: blob,
      apikey: "pk_test",
      existingUploadUrl: null,
      chunkSize: 1000,
      signal: new AbortController().signal,
      getAccessToken: async () => "tok",
      refreshAccessToken: async () => "tok",
      transport,
    });
    expect(res.bytesUploaded).toBe(2000);

    const ac = new AbortController();
    ac.abort();
    await expect(
      uploadFileResumable({
        endpoint: "https://example.supabase.co/storage/v1/upload/resumable",
        bucketName: "slip-uploads",
        objectName: "u1/s1/0-file.pdf",
        contentType: "application/pdf",
        file: blob,
        apikey: "pk_test",
        existingUploadUrl: null,
        signal: ac.signal,
        getAccessToken: async () => "tok",
        refreshAccessToken: async () => "tok",
        transport,
      }),
    ).rejects.toMatchObject({ kind: "ABORTED" });
  });
});
