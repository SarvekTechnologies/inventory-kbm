import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SlipUploadDb } from "./slip-upload-db";
import { TusUploadError, type TusRequestInit, type TusResponse, type TusTransport } from "./tus-upload";

let currentToken: string | null = "token-valid";
let refreshedToken: string | null = "token-refreshed";

vi.mock("@/frontend/lib/supabase", () => ({
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: { session: currentToken ? { access_token: currentToken } : null },
      }),
      refreshSession: async () => ({
        data: { session: refreshedToken ? { access_token: refreshedToken } : null },
        error: refreshedToken ? null : new Error("Expired"),
      }),
    },
  }),
}));

function makePdf(name: string, size = 128, fillByte = 5): File {
  return new File([new Uint8Array(size).fill(fillByte)], name, { type: "application/pdf" });
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for condition");
}

describe("SlipUploadManager", () => {
  beforeEach(() => {
    currentToken = "token-valid";
    refreshedToken = "token-refreshed";
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk_test");
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("saves originals locally before init/transfer, executes TUS upload, completes, and removes blobs only on confirmation", async () => {
    const db = new SlipUploadDb();
    const events: string[] = [];

    const transport: TusTransport = async (req: TusRequestInit): Promise<TusResponse> => {
      events.push(`tus:${req.method}`);
      if (req.method === "POST") {
        return { status: 201, headers: { location: "/storage/v1/upload/resumable/u1" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        const len = req.body?.size ?? 0;
        req.onUploadProgress?.(len);
        return { status: 204, headers: { "upload-offset": String(len) }, bodyText: "" };
      }
      return { status: 200, headers: {}, bodyText: "" };
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.endsWith("/init")) {
        events.push("api:init");
        // Verify original blob is ALREADY saved in local DB before init network call.
        expect(await db.getBlob(body.slipId, 0, "original")).not.toBeNull();
        return new Response(
          JSON.stringify({
            id: body.slipId,
            slip_no: "LS-20261217-0001",
            status: "uploading",
            upload_status: "QUEUED",
            idempotency_key: body.idempotencyKey,
            content_fingerprint: body.contentFingerprint,
            version: 1,
            upload_error: null,
            attachment_path: null,
            extra_attachment_paths: [],
            preview_paths: [],
            already_exists: false,
            files: [
              {
                id: "f1",
                file_index: 0,
                storage_path: `u1/${body.slipId}/0-abc.pdf`,
                preview_path: null,
                file_type: "pdf",
                mime_type: "application/pdf",
                original_name: "doc.pdf",
                original_size: 128,
                upload_size: 128,
                checksum_sha256: body.files[0].checksumSha256,
                upload_status: "QUEUED",
                bytes_uploaded: 0,
                tus_upload_url: null,
                error_message: null,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/state")) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (url.endsWith("/complete")) {
        events.push("api:complete");
        // Local blobs must STILL exist right up until /complete returns!
        const id = url.split("/").slice(-2, -1)[0]!;
        expect(await db.getBlob(id, 0, "original")).not.toBeNull();
        return new Response(
          JSON.stringify({
            id,
            slip_no: "LS-20261217-0001",
            status: "submitted",
            upload_status: "COMPLETED",
            version: 2,
            already_completed: false,
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db, transport);
    const completedSpy = vi.fn();
    manager.setCallbacks({ onSlipCompleted: completedSpy });

    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });
    const rec = await manager.enqueue({ files: [makePdf("doc.pdf", 128)], customerName: "Test" });

    // Prevent rapid double-click duplicate
    await expect(manager.enqueue({ files: [makePdf("doc.pdf", 128)], customerName: "Test" })).rejects.toThrow(
      /already in the upload queue/i,
    );

    await waitFor(() => manager.getSnapshot().items.find((x) => x.slipId === rec.slipId)?.status === "COMPLETED");

    expect(events).toEqual(["api:init", "tus:POST", "tus:PATCH", "api:complete"]);
    expect(completedSpy).toHaveBeenCalledTimes(1);
    // Blobs removed after server confirmation!
    expect(await db.getBlob(rec.slipId, 0, "original")).toBeNull();
    expect(await db.getBlob(rec.slipId, 0, "upload")).toBeNull();
  });

  it("queues offline without failing and preserves original files until reconnect", async () => {
    const db = new SlipUploadDb();
    vi.stubGlobal("navigator", { onLine: false });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db);
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });

    const rec = await manager.enqueue({ files: [makePdf("offline.pdf", 256)] });
    await waitFor(() => Boolean(manager.getSnapshot().items[0]?.files[0]?.mediaPrepared));

    const item = manager.getSnapshot().items[0]!;
    expect(item.status).toBe("QUEUED");
    expect(item.retryCount).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.getBlob(rec.slipId, 0, "original")).not.toBeNull();
  });

  it("reconciles interrupted UPLOADING items on restart when server already completed", async () => {
    const db = new SlipUploadDb();
    const slipId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    await db.saveNewUploadWithOriginals(
      {
        slipId,
        idempotencyKey: "idem-restart-1234",
        staffId: "u1",
        staffName: "Staff One",
        area: "staff",
        createdAt: Date.now() - 5000,
        updatedAt: Date.now() - 4000,
        completedAt: null,
        serverSlipNo: "LS-20261217-0005",
        serverVersion: 1,
        customerName: "",
        vehicleNo: "",
        notes: "",
        allowDuplicate: false,
        contentFingerprint: "abc",
        status: "UPLOADING",
        progressPct: 99,
        totalBytes: 128,
        uploadedBytes: 128,
        retryCount: 0,
        nextRetryAt: null,
        lastError: null,
        errorCode: null,
        needsAttentionReason: null,
        duplicateSlipId: null,
        duplicateSlipNo: null,
        dbInitialized: true,
        files: [
          {
            fileIndex: 0,
            clientFileId: "cf1",
            originalName: "lost-ack.pdf",
            originalSize: 128,
            originalMimeType: "application/pdf",
            fileType: "pdf",
            mediaPrepared: true,
            uploadSize: 128,
            uploadMimeType: "application/pdf",
            hasPreview: false,
            checksumSha256: "a".repeat(64),
            storagePath: `u1/${slipId}/0-f.pdf`,
            previewPath: null,
            tusUploadUrl: "https://example.supabase.co/storage/v1/upload/resumable/s1",
            previewUploaded: false,
            bytesUploaded: 128,
            fileStatus: "UPLOADING",
            errorMessage: null,
          },
        ],
      },
      [makePdf("lost-ack.pdf", 128)],
    );

    const transportSpy = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/reconcile")) {
          return new Response(
            JSON.stringify({
              uploads: [
                {
                  id: slipId,
                  slip_no: "LS-20261217-0005",
                  status: "submitted",
                  upload_status: "COMPLETED",
                  idempotency_key: "idem-restart-1234",
                  content_fingerprint: "abc",
                  version: 2,
                  upload_error: null,
                  attachment_path: `u1/${slipId}/0-f.pdf`,
                  extra_attachment_paths: [],
                  preview_paths: [],
                  files: [],
                },
              ],
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected fetch ${String(input)}`);
      }),
    );

    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db, transportSpy as unknown as TusTransport);
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });

    const reconciled = manager.getSnapshot().items.find((i) => i.slipId === slipId)!;
    expect(reconciled.status).toBe("COMPLETED");
    expect(reconciled.progressPct).toBe(100);
    expect(transportSpy).not.toHaveBeenCalled();
    expect(await db.getBlob(slipId, 0, "original")).toBeNull();
  });

  it("moves to NEEDS_ATTENTION when session expires and resumes automatically once re-authenticated", async () => {
    const db = new SlipUploadDb();
    let allowUpload = false;

    const transport: TusTransport = async (req): Promise<TusResponse> => {
      if (!allowUpload) {
        return { status: 401, headers: {}, bodyText: "JWT expired" };
      }
      if (req.method === "POST") {
        return { status: 201, headers: { location: "/storage/v1/upload/resumable/u-auth" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        const len = req.body?.size ?? 0;
        return { status: 204, headers: { "upload-offset": String(len) }, bodyText: "" };
      }
      return { status: 200, headers: {}, bodyText: "" };
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (url.endsWith("/init")) {
          return new Response(
            JSON.stringify({
              id: body.slipId,
              slip_no: "LS-20261217-0009",
              status: "uploading",
              upload_status: "QUEUED",
              idempotency_key: body.idempotencyKey,
              content_fingerprint: body.contentFingerprint,
              version: 1,
              upload_error: null,
              attachment_path: null,
              extra_attachment_paths: [],
              preview_paths: [],
              files: [
                {
                  id: "f1",
                  file_index: 0,
                  storage_path: `u1/${body.slipId}/0-auth.pdf`,
                  preview_path: null,
                  file_type: "pdf",
                  mime_type: "application/pdf",
                  original_name: "auth.pdf",
                  original_size: 128,
                  upload_size: 128,
                  checksum_sha256: body.files[0].checksumSha256,
                  upload_status: "QUEUED",
                  bytes_uploaded: 0,
                  tus_upload_url: null,
                  error_message: null,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/reconcile")) {
          return new Response(JSON.stringify({ uploads: [] }), { status: 200 });
        }
        if (url.endsWith("/state")) {
          return new Response(JSON.stringify({}), { status: 200 });
        }
        if (url.endsWith("/complete")) {
          const id = url.split("/").slice(-2, -1)[0]!;
          return new Response(
            JSON.stringify({
              id,
              slip_no: "LS-20261217-0009",
              status: "submitted",
              upload_status: "COMPLETED",
              version: 2,
              already_completed: false,
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected fetch ${url}`);
      }),
    );

    refreshedToken = null; // Simulate expired refresh token
    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db, transport);
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });

    const rec = await manager.enqueue({ files: [makePdf("auth.pdf", 128)] });
    await waitFor(() => manager.getSnapshot().items[0]?.status === "NEEDS_ATTENTION");

    const blocked = manager.getSnapshot().items[0]!;
    expect(blocked.errorCode).toBe("AUTH_EXPIRED");
    expect(await db.getBlob(rec.slipId, 0, "original")).not.toBeNull();

    // User re-authenticates -> fresh initialize() auto-resumes and completes!
    currentToken = "token-fresh";
    refreshedToken = "token-fresh";
    allowUpload = true;
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });
    await waitFor(() => manager.getSnapshot().items[0]?.status === "COMPLETED");
    expect(await db.getBlob(rec.slipId, 0, "original")).toBeNull();
  });

  it("supports pausing and resuming an active upload and queueing consecutive slips without blocking", async () => {
    const db = new SlipUploadDb();
    let releaseSecondSlip!: () => void;
    const secondSlipStarted = new Promise<void>((resolve) => {
      releaseSecondSlip = resolve;
    });
    let activeTransfers = 0;
    let maxConcurrent = 0;

    const transport: TusTransport = async (req): Promise<TusResponse> => {
      if (req.method === "POST") {
        return {
          status: 201,
          headers: { location: `/storage/v1/upload/resumable/${encodeURIComponent(req.headers["upload-metadata"] ?? "s")}` },
          bodyText: "",
        };
      }
      if (req.method === "HEAD") {
        return { status: 200, headers: { "upload-offset": "0" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        activeTransfers += 1;
        maxConcurrent = Math.max(maxConcurrent, activeTransfers);
        if (req.url.includes("b.pdf") || maxConcurrent === 1) {
          releaseSecondSlip();
        }
        await new Promise((r) => setTimeout(r, 25));
        activeTransfers -= 1;
        if (req.signal.aborted) {
          return { status: 0, headers: {}, bodyText: "" };
        }
        const len = req.body?.size ?? 0;
        return { status: 204, headers: { "upload-offset": String(len) }, bodyText: "" };
      }
      return { status: 200, headers: {}, bodyText: "" };
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (url.endsWith("/init")) {
          return new Response(
            JSON.stringify({
              id: body.slipId,
              slip_no: `LS-${body.slipId.slice(0, 4)}`,
              status: "uploading",
              upload_status: "QUEUED",
              idempotency_key: body.idempotencyKey,
              content_fingerprint: body.contentFingerprint,
              version: 1,
              upload_error: null,
              attachment_path: null,
              extra_attachment_paths: [],
              preview_paths: [],
              files: [
                {
                  id: "f1",
                  file_index: 0,
                  storage_path: `u1/${body.slipId}/0-${body.files[0].originalName}`,
                  preview_path: null,
                  file_type: "pdf",
                  mime_type: "application/pdf",
                  original_name: body.files[0].originalName,
                  original_size: 200,
                  upload_size: 200,
                  checksum_sha256: body.files[0].checksumSha256,
                  upload_status: "QUEUED",
                  bytes_uploaded: 0,
                  tus_upload_url: null,
                  error_message: null,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/state") || url.endsWith("/reconcile")) {
          return new Response(JSON.stringify({ uploads: [] }), { status: 200 });
        }
        if (url.endsWith("/complete")) {
          const id = url.split("/").slice(-2, -1)[0]!;
          return new Response(
            JSON.stringify({
              id,
              slip_no: `LS-${id.slice(0, 4)}`,
              status: "submitted",
              upload_status: "COMPLETED",
              version: 2,
              already_completed: false,
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected fetch ${url}`);
      }),
    );

    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db, transport);
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });

    const s1 = await manager.enqueue({ files: [makePdf("a.pdf", 200, 1)] });
    const s2 = await manager.enqueue({ files: [makePdf("b.pdf", 200, 2)] });
    const s3 = await manager.enqueue({ files: [makePdf("c.pdf", 200, 3)] });

    await manager.pause(s1.slipId);
    expect(manager.getSnapshot().items.find((i) => i.slipId === s1.slipId)?.status).toBe("PAUSED");

    await secondSlipStarted;
    await waitFor(
      () =>
        manager.getSnapshot().items.find((i) => i.slipId === s2.slipId)?.status === "COMPLETED" &&
        manager.getSnapshot().items.find((i) => i.slipId === s3.slipId)?.status === "COMPLETED",
    );

    // Paused s1 stays PAUSED while s2 and s3 finished!
    expect(manager.getSnapshot().items.find((i) => i.slipId === s1.slipId)?.status).toBe("PAUSED");

    await manager.resume(s1.slipId);
    await waitFor(() => manager.getSnapshot().items.find((i) => i.slipId === s1.slipId)?.status === "COMPLETED");
    expect(maxConcurrent).toBeLessThanOrEqual(2);
  });

  it("retries transient network failures with backoff, transitions to FAILED at limit, and supports manual retry", async () => {
    const db = new SlipUploadDb();
    let shouldFailUpload = true;
    let initCalls = 0;

    // Fast-forward long retry backoff timers while preserving short test polling timers.
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      fn: (...args: unknown[]) => void,
      ms?: number,
      ...args: unknown[]
    ) => {
      const effectiveMs = typeof ms === "number" && ms >= 500 ? 10 : ms;
      return realSetTimeout(fn, effectiveMs, ...args);
    }) as typeof setTimeout);

    const transport: TusTransport = async (req): Promise<TusResponse> => {
      if (req.method === "POST") {
        return { status: 201, headers: { location: "/storage/v1/upload/resumable/r1" }, bodyText: "" };
      }
      if (req.method === "HEAD") {
        return { status: 200, headers: { "upload-offset": "0" }, bodyText: "" };
      }
      if (req.method === "PATCH") {
        if (shouldFailUpload) {
          throw new TusUploadError("NETWORK", "Transient TCP reset");
        }
        const len = req.body?.size ?? 0;
        return { status: 204, headers: { "upload-offset": String(len) }, bodyText: "" };
      }
      return { status: 200, headers: {}, bodyText: "" };
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (url.endsWith("/init")) {
          initCalls += 1;
          return new Response(
            JSON.stringify({
              id: body.slipId,
              slip_no: "LS-RETRY-1",
              status: "uploading",
              upload_status: "QUEUED",
              idempotency_key: body.idempotencyKey,
              content_fingerprint: body.contentFingerprint,
              version: 1,
              upload_error: null,
              attachment_path: null,
              extra_attachment_paths: [],
              preview_paths: [],
              files: [
                {
                  id: "f1",
                  file_index: 0,
                  storage_path: `u1/${body.slipId}/0-retry.pdf`,
                  preview_path: null,
                  file_type: "pdf",
                  mime_type: "application/pdf",
                  original_name: "retry.pdf",
                  original_size: 256,
                  upload_size: 256,
                  checksum_sha256: body.files[0].checksumSha256,
                  upload_status: "QUEUED",
                  bytes_uploaded: 0,
                  tus_upload_url: null,
                  error_message: null,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/state") || url.endsWith("/reconcile")) {
          return new Response(JSON.stringify({ uploads: [] }), { status: 200 });
        }
        if (url.endsWith("/complete")) {
          const id = url.split("/").slice(-2, -1)[0]!;
          return new Response(
            JSON.stringify({
              id,
              slip_no: "LS-RETRY-1",
              status: "submitted",
              upload_status: "COMPLETED",
              version: 2,
              already_completed: false,
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected fetch ${url}`);
      }),
    );

    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db, transport);
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });

    const rec = await manager.enqueue({ files: [makePdf("retry.pdf", 256, 9)] });
    await waitFor(() => manager.getSnapshot().items.find((i) => i.slipId === rec.slipId)?.status === "FAILED");

    const failed = manager.getSnapshot().items.find((i) => i.slipId === rec.slipId)!;
    expect(failed.retryCount).toBe(6);
    expect(initCalls).toBe(1);
    expect(await db.getBlob(rec.slipId, 0, "original")).not.toBeNull();

    // Recover manually without re-initializing DB row or losing local files.
    shouldFailUpload = false;
    await manager.retry(rec.slipId);
    await waitFor(() => manager.getSnapshot().items.find((i) => i.slipId === rec.slipId)?.status === "COMPLETED");
    expect(await db.getBlob(rec.slipId, 0, "original")).toBeNull();
  });

  it("blocks accidental double-submit and flags server-side duplicate content as NEEDS_ATTENTION", async () => {
    const db = new SlipUploadDb();
    const transport: TusTransport = async () => ({ status: 200, headers: {}, bodyText: "" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/reconcile")) {
          return new Response(JSON.stringify({ uploads: [] }), { status: 200 });
        }
        if (url.endsWith("/init")) {
          return new Response(
            JSON.stringify({
              error: {
                code: "duplicate-slip",
                message: "This slip looks identical to LS-EXISTING-9.",
                details: { existing_id: "existing-uuid", existing_slip_no: "LS-EXISTING-9" },
              },
            }),
            { status: 409, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch ${url}`);
      }),
    );

    const { SlipUploadManager } = await import("./slip-upload-manager");
    const manager = new SlipUploadManager(db, transport);
    await manager.initialize({ staffId: "u1", staffName: "Staff One", area: "staff" });

    const file = makePdf("dup.pdf", 180, 77);
    const first = await manager.enqueue({ files: [file], vehicleNo: "RJ14AB1234" });

    await expect(manager.enqueue({ files: [file], vehicleNo: "RJ14AB1234" })).rejects.toThrow(
      /already in the upload queue/i,
    );

    await waitFor(() => manager.getSnapshot().items.find((i) => i.slipId === first.slipId)?.status === "NEEDS_ATTENTION");
    const item = manager.getSnapshot().items.find((i) => i.slipId === first.slipId)!;
    expect(item.errorCode).toBe("DUPLICATE_SLIP");
    expect(item.duplicateSlipNo).toBe("LS-EXISTING-9");
    expect(await db.getBlob(first.slipId, 0, "original")).not.toBeNull();
  });
});
