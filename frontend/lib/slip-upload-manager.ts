"use client";

import { ApiClientError, apiFetch } from "@/frontend/lib/api-client";
import { prepareSlipMedia } from "@/frontend/lib/slip-media";
import {
  slipUploadDb,
  type LocalSlipUploadRecord,
  type LocalUploadFileMeta,
  type SlipUploadDb,
} from "@/frontend/lib/slip-upload-db";
import { getSupabase } from "@/frontend/lib/supabase";
import { TusUploadError, uploadFileResumable, type TusTransport } from "@/frontend/lib/tus-upload";
import {
  buildContentFingerprint,
  computeOverallProgressPct,
  computeRetryDelayMs,
  MAX_CONCURRENT_SLIP_UPLOADS,
  MAX_UPLOAD_RETRY_ATTEMPTS,
  type CompleteUploadResponse,
  type DuplicateCheckResponse,
  type ServerUploadSnapshot,
} from "@/shared/slip-uploads";
import { attachmentKind, MAX_SLIP_FILES, normalizeAttachmentMime, normalizeVehicle } from "@/shared/slips";
import { BUCKETS, supabasePublicConfig } from "@/shared/supabase-config";

export interface UploadManagerSnapshot {
  staffId: string | null;
  online: boolean;
  items: LocalSlipUploadRecord[];
}

export interface EnqueueSlipUploadInput {
  files: File[];
  customerName?: string;
  vehicleNo?: string;
  notes?: string;
  allowDuplicate?: boolean;
}

export interface UploadManagerCallbacks {
  onSlipCompleted?: (res: CompleteUploadResponse, record: LocalSlipUploadRecord) => void;
  onNotify?: (tone: "success" | "error" | "info", message: string) => void;
}

const BROADCAST_CHANNEL = "kbm-slip-uploads-v1";
const PROGRESS_DB_THROTTLE_MS = 1_500;

function nowMs(): number {
  return Date.now();
}

function isOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

function isRetryableApiError(err: unknown): boolean {
  if (err instanceof ApiClientError) {
    return err.status === 0 || err.status === 429 || err.status >= 500;
  }
  return err instanceof TypeError;
}

function isAuthError(err: unknown): boolean {
  if (err instanceof TusUploadError) return err.kind === "AUTH_EXPIRED";
  if (err instanceof ApiClientError) return err.status === 401 || err.code === "unauthenticated";
  return false;
}

export class SlipUploadManager {
  private staffId: string | null = null;
  private staffName = "";
  private area: "admin" | "staff" = "staff";
  private online = isOnline();
  private items: LocalSlipUploadRecord[] = [];
  private snapshot: UploadManagerSnapshot = { staffId: null, online: this.online, items: [] };

  private listeners = new Set<() => void>();
  private callbacks: UploadManagerCallbacks = {};
  private activeControllers = new Map<string, AbortController>();
  private activeRuns = new Map<string, Promise<void>>();
  private dbLocks = new Map<string, Promise<void>>();
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastProgressPersist = new Map<string, number>();
  private channel: BroadcastChannel | null = null;
  private eventsBound = false;
  private initInFlight: Promise<void> | null = null;
  private pumping = false;
  private pumpAgain = false;

  constructor(
    private readonly db: SlipUploadDb = slipUploadDb,
    private readonly transport?: TusTransport,
  ) {}

  setCallbacks(callbacks: UploadManagerCallbacks) {
    this.callbacks = callbacks;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): UploadManagerSnapshot => {
    return this.snapshot;
  };

  private emit() {
    this.snapshot = {
      staffId: this.staffId,
      online: this.online,
      items: this.items,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private broadcastChange() {
    try {
      this.channel?.postMessage({ type: "sync", staffId: this.staffId });
    } catch {
      // BroadcastChannel may be closed or unsupported
    }
  }

  private bindGlobalEvents() {
    if (this.eventsBound || typeof window === "undefined") return;
    this.eventsBound = true;

    window.addEventListener("online", () => {
      this.online = true;
      for (const timer of this.retryTimers.values()) clearTimeout(timer);
      this.retryTimers.clear();
      for (const item of this.items) {
        if (item.status === "QUEUED") {
          item.nextRetryAt = null;
        }
      }
      this.emit();
      void this.reconcileAndPump();
    });

    window.addEventListener("offline", () => {
      this.online = false;
      this.emit();
    });

    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL);
        this.channel.onmessage = (event) => {
          const msg = event.data as { type?: string; staffId?: string } | null;
          if (msg?.type === "sync" && msg.staffId && msg.staffId === this.staffId) {
            void this.reloadFromDb();
          }
        };
      } catch {
        this.channel = null;
      }
    }
  }

  /**
   * Initializes the persistent queue for the authenticated user, recovers any
   * interrupted uploads from IndexedDB, reconciles with the server, and starts
   * uploading automatically.
   */
  async initialize(user: { staffId: string; staffName: string; area: "admin" | "staff" }): Promise<void> {
    this.bindGlobalEvents();
    this.online = isOnline();

    const userChanged = this.staffId !== user.staffId;
    this.staffId = user.staffId;
    this.staffName = user.staffName;
    this.area = user.area;

    if (userChanged) {
      for (const controller of this.activeControllers.values()) controller.abort();
      this.activeControllers.clear();
      for (const timer of this.retryTimers.values()) clearTimeout(timer);
      this.retryTimers.clear();
    }

    if (this.initInFlight && !userChanged) {
      return this.initInFlight;
    }

    const work = (async () => {
      await this.reloadFromDb();
      let changed = false;

      for (const item of this.items) {
        if (item.status === "UPLOADING" && !this.activeControllers.has(item.slipId)) {
          // Recover uploads interrupted by refresh or browser restart.
          item.status = "QUEUED";
          item.nextRetryAt = null;
          item.updatedAt = nowMs();
          await this.db.putUpload(item);
          changed = true;
        } else if (item.status === "NEEDS_ATTENTION" && item.errorCode === "AUTH_EXPIRED") {
          // User has re-authenticated with the same account: resume automatically.
          item.status = "QUEUED";
          item.errorCode = null;
          item.needsAttentionReason = null;
          item.lastError = null;
          item.retryCount = 0;
          item.nextRetryAt = null;
          item.updatedAt = nowMs();
          await this.db.putUpload(item);
          changed = true;
        }
      }

      await this.db.pruneCompleted(user.staffId);
      if (changed) {
        await this.reloadFromDb();
      }
      await this.reconcileWithServer();
      this.pumpQueue();
    })();

    this.initInFlight = work.finally(() => {
      this.initInFlight = null;
    });
    return this.initInFlight;
  }

  private async reloadFromDb() {
    if (!this.staffId) return;
    const rows = await this.db.listByStaff(this.staffId);
    // Preserve live byte progress for slips actively uploading in this tab.
    this.items = rows.map((row) => {
      if (!this.activeControllers.has(row.slipId)) return row;
      const current = this.items.find((x) => x.slipId === row.slipId);
      if (!current) return row;
      if (current.uploadedBytes > row.uploadedBytes) {
        return { ...row, uploadedBytes: current.uploadedBytes, progressPct: current.progressPct };
      }
      return row;
    });
    this.emit();
  }

  private async withDbLock<T>(slipId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.dbLocks.get(slipId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.catch(() => undefined).then(() => next);
    this.dbLocks.set(slipId, tail);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.dbLocks.get(slipId) === tail) {
        this.dbLocks.delete(slipId);
      }
    }
  }

  private async mutateSlipRecord(
    slipId: string,
    mutator: (
      current: LocalSlipUploadRecord,
    ) => LocalSlipUploadRecord | null | Promise<LocalSlipUploadRecord | null>,
    options: { broadcast?: boolean; guardSignal?: AbortSignal; blockPausedOrCompleted?: boolean } = {},
  ): Promise<LocalSlipUploadRecord | null> {
    return this.withDbLock(slipId, async () => {
      if (options.guardSignal?.aborted) return null;
      const current = await this.db.getUpload(slipId);
      if (!current) return null;
      if (options.blockPausedOrCompleted && (current.status === "PAUSED" || current.status === "COMPLETED")) {
        return null;
      }
      const next = await mutator({
        ...current,
        files: current.files.map((f) => ({ ...f })),
      });
      if (!next) return null;
      await this.saveAndRefreshItem(next, options.broadcast ?? true);
      return next;
    });
  }

  private async saveAndRefreshItem(updated: LocalSlipUploadRecord, broadcast = true) {
    updated.updatedAt = nowMs();
    await this.db.putUpload(updated);
    const idx = this.items.findIndex((i) => i.slipId === updated.slipId);
    if (idx >= 0) {
      this.items = [...this.items.slice(0, idx), updated, ...this.items.slice(idx + 1)];
    } else {
      this.items = [updated, ...this.items];
    }
    this.emit();
    if (broadcast) this.broadcastChange();
  }

  private updateInMemoryProgress(slipId: string, fileIndex: number, bytesUploaded: number) {
    const idx = this.items.findIndex((i) => i.slipId === slipId);
    if (idx < 0) return;
    const item = this.items[idx]!;
    if (item.status !== "UPLOADING") return;
    const files = item.files.map((f) =>
      f.fileIndex === fileIndex ? { ...f, bytesUploaded: Math.max(f.bytesUploaded, bytesUploaded) } : f,
    );
    const uploadedBytes = files.reduce((sum, f) => sum + Math.min(f.uploadSize, f.bytesUploaded), 0);
    const totalBytes = Math.max(1, files.reduce((sum, f) => sum + f.uploadSize, 0));
    const progressPct = computeOverallProgressPct(uploadedBytes, totalBytes, item.status);

    const next: LocalSlipUploadRecord = {
      ...item,
      files,
      uploadedBytes,
      totalBytes,
      progressPct,
    };
    this.items = [...this.items.slice(0, idx), next, ...this.items.slice(idx + 1)];
    this.emit();

    const now = nowMs();
    const last = this.lastProgressPersist.get(slipId) ?? 0;
    if (now - last >= PROGRESS_DB_THROTTLE_MS) {
      this.lastProgressPersist.set(slipId, now);
      void this.mutateSlipRecord(
        slipId,
        (existing) => {
          if (existing.status !== "UPLOADING") return null;
          existing.files = existing.files.map((ef) => {
            const nf = files.find((x) => x.fileIndex === ef.fileIndex);
            return nf ? { ...ef, bytesUploaded: Math.max(ef.bytesUploaded, nf.bytesUploaded) } : ef;
          });
          existing.uploadedBytes = uploadedBytes;
          existing.totalBytes = totalBytes;
          existing.progressPct = computeOverallProgressPct(uploadedBytes, totalBytes, existing.status);
          return existing;
        },
        { broadcast: false },
      );
    }
  }

  /**
   * Hydrates the manager from local browser session cookies when server-streamed
   * Suspense auth has not finished or the device opened offline.
   */
  async ensureInitializedFromClientSession(fallbackArea: "admin" | "staff" = "staff"): Promise<boolean> {
    if (this.staffId) return true;
    try {
      const { data } = await getSupabase().auth.getSession();
      const user = data.session?.user;
      if (!user?.id) return false;
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
      const staffName =
        typeof meta.full_name === "string" && meta.full_name.trim()
          ? meta.full_name.trim()
          : user.email ?? "Staff";
      const area: "admin" | "staff" = appMeta.role === "admin" ? "admin" : fallbackArea;
      await this.initialize({ staffId: user.id, staffName, area });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Immediately writes the selected files into IndexedDB and queues the slip
   * for background compression & resumable upload.
   */
  async enqueue(input: EnqueueSlipUploadInput): Promise<LocalSlipUploadRecord> {
    if (!this.staffId) {
      await this.ensureInitializedFromClientSession(this.area);
    }
    if (!this.staffId) {
      throw new Error("Please wait for your session to load before uploading.");
    }
    if (!input.files.length) {
      throw new Error("Take a photo or choose a file first.");
    }
    if (input.files.length > MAX_SLIP_FILES) {
      throw new Error(`You can upload at most ${MAX_SLIP_FILES} files per slip.`);
    }

    const customerName = (input.customerName ?? "").trim();
    const vehicleNo = normalizeVehicle(input.vehicleNo ?? "");
    const notes = (input.notes ?? "").trim();

    // Prevent accidental rapid double-click queueing of identical unsent files.
    const incomingSig = input.files.map((f) => `${f.name}:${f.size}:${f.lastModified}`).join("|");
    const activeMatch = this.items.find((item) => {
      if (item.status === "COMPLETED" || item.status === "FAILED") return false;
      const itemSig = item.files.map((f) => `${f.originalName}:${f.originalSize}`).join("|");
      const incomingSimpleSig = input.files.map((f) => `${f.name}:${f.size}`).join("|");
      return (
        itemSig === incomingSimpleSig &&
        item.customerName === customerName &&
        item.vehicleNo === vehicleNo &&
        nowMs() - item.createdAt < 60_000
      );
    });
    if (activeMatch && !input.allowDuplicate && incomingSig.length > 0) {
      throw new Error("This slip is already in the upload queue.");
    }

    const slipId = crypto.randomUUID();
    const idempotencyKey = crypto.randomUUID();
    const createdAt = nowMs();

    const filesMeta: LocalUploadFileMeta[] = input.files.map((file, i) => {
      const kind = attachmentKind(file.type, file.name);
      if (!kind) {
        throw new Error(`${file.name}: choose a photo (JPG, PNG, WebP) or PDF.`);
      }
      const mime = normalizeAttachmentMime(file.type, file.name);
      return {
        fileIndex: i,
        clientFileId: crypto.randomUUID(),
        originalName: file.name || `slip-${i + 1}`,
        originalSize: file.size,
        originalMimeType: mime,
        fileType: kind,
        mediaPrepared: false,
        uploadSize: file.size,
        uploadMimeType: mime,
        hasPreview: kind === "image",
        checksumSha256: null,
        storagePath: null,
        previewPath: null,
        tusUploadUrl: null,
        previewUploaded: false,
        bytesUploaded: 0,
        fileStatus: "QUEUED",
        errorMessage: null,
      };
    });

    const totalBytes = Math.max(1, filesMeta.reduce((s, f) => s + f.uploadSize, 0));
    const record: LocalSlipUploadRecord = {
      slipId,
      idempotencyKey,
      staffId: this.staffId,
      staffName: this.staffName,
      area: this.area,
      createdAt,
      updatedAt: createdAt,
      completedAt: null,
      serverSlipNo: null,
      serverVersion: null,
      customerName,
      vehicleNo,
      notes,
      allowDuplicate: Boolean(input.allowDuplicate),
      contentFingerprint: null,
      status: "QUEUED",
      progressPct: 0,
      totalBytes,
      uploadedBytes: 0,
      retryCount: 0,
      nextRetryAt: null,
      lastError: null,
      errorCode: null,
      needsAttentionReason: null,
      duplicateSlipId: null,
      duplicateSlipNo: null,
      dbInitialized: false,
      files: filesMeta,
    };

    await this.db.saveNewUploadWithOriginals(record, input.files);
    this.items = [record, ...this.items];
    this.emit();
    this.broadcastChange();
    this.pumpQueue();
    return record;
  }

  /** Checks server for duplicate slip files before starting transfer (optional preflight). */
  async checkServerDuplicate(contentFingerprint: string): Promise<DuplicateCheckResponse> {
    return apiFetch<DuplicateCheckResponse>("/api/slips/uploads/check-duplicate", {
      method: "POST",
      body: { contentFingerprint },
    });
  }

  async pause(slipId: string): Promise<void> {
    const timer = this.retryTimers.get(slipId);
    if (timer) {
      clearTimeout(timer);
      this.retryTimers.delete(slipId);
    }
    const controller = this.activeControllers.get(slipId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(slipId);
    }
    const current = await this.mutateSlipRecord(slipId, (existing) => {
      if (existing.status === "COMPLETED") return null;
      existing.status = "PAUSED";
      existing.nextRetryAt = null;
      existing.lastError = null;
      return existing;
    });

    if (current?.dbInitialized && this.online) {
      void this.syncServerState(current, "PAUSED").catch(() => undefined);
    }
  }

  async resume(slipId: string): Promise<void> {
    await this.mutateSlipRecord(slipId, (existing) => {
      if (existing.status === "COMPLETED") return null;
      existing.status = "QUEUED";
      existing.retryCount = 0;
      existing.nextRetryAt = null;
      existing.lastError = null;
      existing.errorCode = null;
      existing.needsAttentionReason = null;
      return existing;
    });
    this.pumpQueue();
  }

  async retry(slipId: string, options: { allowDuplicate?: boolean } = {}): Promise<void> {
    const timer = this.retryTimers.get(slipId);
    if (timer) {
      clearTimeout(timer);
      this.retryTimers.delete(slipId);
    }
    await this.mutateSlipRecord(slipId, (existing) => {
      if (existing.status === "COMPLETED") return null;
      if (options.allowDuplicate) existing.allowDuplicate = true;
      existing.status = "QUEUED";
      existing.retryCount = 0;
      existing.nextRetryAt = null;
      existing.lastError = null;
      existing.errorCode = null;
      existing.needsAttentionReason = null;
      existing.duplicateSlipId = null;
      existing.duplicateSlipNo = null;
      return existing;
    });
    this.pumpQueue();
  }

  async cancel(slipId: string): Promise<void> {
    const timer = this.retryTimers.get(slipId);
    if (timer) {
      clearTimeout(timer);
      this.retryTimers.delete(slipId);
    }
    const controller = this.activeControllers.get(slipId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(slipId);
    }
    await this.withDbLock(slipId, async () => {
      const current = await this.db.getUpload(slipId);
      if (current?.dbInitialized && current.status !== "COMPLETED" && this.online) {
        await apiFetch(`/api/slips/uploads/${slipId}/cancel`, { method: "POST", body: {} }).catch(() => undefined);
      }
      await this.db.deleteUploadAndBlobs(slipId);
    });
    this.items = this.items.filter((i) => i.slipId !== slipId);
    this.emit();
    this.broadcastChange();
    this.pumpQueue();
  }

  async dismiss(slipId: string): Promise<void> {
    const removed = await this.withDbLock(slipId, async () => {
      const current = await this.db.getUpload(slipId);
      if (!current || current.status !== "COMPLETED") return false;
      await this.db.deleteUploadAndBlobs(slipId);
      return true;
    });
    if (!removed) return;
    this.items = this.items.filter((i) => i.slipId !== slipId);
    this.emit();
    this.broadcastChange();
  }

  async clearCompleted(): Promise<void> {
    const completedIds = this.items.filter((i) => i.status === "COMPLETED").map((i) => i.slipId);
    for (const id of completedIds) {
      await this.db.deleteUploadAndBlobs(id);
    }
    this.items = this.items.filter((i) => i.status !== "COMPLETED");
    this.emit();
    this.broadcastChange();
  }

  private async reconcileAndPump() {
    await this.reconcileWithServer();
    this.pumpQueue();
  }

  /**
   * Reconciles incomplete DB-initialized uploads with the server so lost
   * confirmations or partially stored files never cause duplicates or wasted retries.
   */
  async reconcileWithServer(): Promise<void> {
    if (!this.staffId || !this.online) return;
    const candidates = this.items.filter((i) => i.dbInitialized && i.status !== "COMPLETED");
    if (!candidates.length) return;

    try {
      const res = await apiFetch<{ uploads: ServerUploadSnapshot[] }>("/api/slips/uploads/reconcile", {
        method: "POST",
        body: { slipIds: candidates.map((c) => c.slipId) },
      });
      for (const snap of res.uploads ?? []) {
        await this.applyServerSnapshot(snap);
      }
    } catch (err) {
      if (isAuthError(err)) {
        for (const c of candidates) {
          await this.mutateSlipRecord(c.slipId, (existing) => {
            if (existing.status === "PAUSED" || existing.status === "COMPLETED") return null;
            existing.status = "NEEDS_ATTENTION";
            existing.errorCode = "AUTH_EXPIRED";
            existing.needsAttentionReason = "Your session expired. Sign in again to resume this upload.";
            return existing;
          });
        }
      }
      // Transient offline/network error during reconciliation: keep local items intact.
    }
  }

  private async applyServerSnapshot(
    snap: ServerUploadSnapshot,
    guardSignal?: AbortSignal,
  ): Promise<LocalSlipUploadRecord | null> {
    return this.withDbLock(snap.id, async () => {
      if (guardSignal?.aborted) return null;
      const local = await this.db.getUpload(snap.id);
      if (!local) return null;

      if (snap.upload_status === "COMPLETED" && snap.status !== "uploading") {
        return await this.finalizeLocalCompletedLocked(local, {
          id: snap.id,
          slip_no: snap.slip_no,
          status: snap.status,
          upload_status: "COMPLETED",
          version: snap.version,
          already_completed: true,
        });
      }

      if (snap.status === "cancelled") {
        local.status = "FAILED";
        local.errorCode = "CANCELLED";
        local.lastError = snap.upload_error ?? "Cancelled";
        await this.saveAndRefreshItem(local);
        return local;
      }

      local.dbInitialized = true;
      local.serverSlipNo = snap.slip_no;
      local.serverVersion = snap.version;
      local.files = local.files.map((lf) => {
        const sf = snap.files.find((x) => x.file_index === lf.fileIndex);
        if (!sf) return lf;
        const stored = Boolean(sf.stored_in_storage) || sf.upload_status === "STORED" || sf.upload_status === "COMPLETED";
        return {
          ...lf,
          storagePath: sf.storage_path,
          previewPath: sf.preview_path,
          tusUploadUrl: lf.tusUploadUrl ?? sf.tus_upload_url,
          previewUploaded: lf.previewUploaded || Boolean(sf.preview_in_storage),
          fileStatus: stored ? "STORED" : lf.fileStatus,
          bytesUploaded: stored ? lf.uploadSize : Math.max(lf.bytesUploaded, sf.bytes_uploaded),
        };
      });

      // Never overwrite a local PAUSED decision from an in-flight snapshot response.
      if (local.status !== "PAUSED" && (snap.upload_status === "STORED" || snap.upload_status === "REGISTERED")) {
        local.status = snap.upload_status;
      }
      const totalBytes = Math.max(1, local.files.reduce((s, f) => s + f.uploadSize, 0));
      const uploadedBytes = local.files.reduce((s, f) => s + Math.min(f.uploadSize, f.bytesUploaded), 0);
      local.totalBytes = totalBytes;
      local.uploadedBytes = uploadedBytes;
      local.progressPct = computeOverallProgressPct(uploadedBytes, totalBytes, local.status);
      await this.saveAndRefreshItem(local);
      return local;
    });
  }

  private async finalizeLocalCompletedLocked(
    local: LocalSlipUploadRecord,
    res: CompleteUploadResponse,
  ): Promise<LocalSlipUploadRecord> {
    const wasCompleted = local.status === "COMPLETED";
    local.status = "COMPLETED";
    local.serverSlipNo = res.slip_no;
    local.serverVersion = res.version;
    local.completedAt = local.completedAt ?? nowMs();
    local.lastError = null;
    local.errorCode = null;
    local.needsAttentionReason = null;
    local.nextRetryAt = null;
    local.files = local.files.map((f) => ({
      ...f,
      fileStatus: "COMPLETED",
      bytesUploaded: f.uploadSize,
      errorMessage: null,
    }));
    local.uploadedBytes = local.totalBytes;
    local.progressPct = 100;

    await this.saveAndRefreshItem(local);
    // Remove local binary files ONLY after confirmed server storage + DB registration.
    await this.db.deleteBlobsForSlip(local.slipId);

    if (!wasCompleted) {
      this.callbacks.onSlipCompleted?.(res, local);
      this.callbacks.onNotify?.("success", `Slip ${res.slip_no} uploaded and sent to admin.`);
    }
    return local;
  }

  private pumpQueue() {
    if (this.pumping) {
      this.pumpAgain = true;
      return;
    }
    this.pumping = true;
    void (async () => {
      try {
        do {
          this.pumpAgain = false;
          if (!this.staffId) break;

          const activeCount = this.activeControllers.size;
          const room = MAX_CONCURRENT_SLIP_UPLOADS - activeCount;
          if (room <= 0) break;

          const now = nowMs();
          const canReachNetwork = this.online && isOnline();
          // Oldest queued first (FIFO) so earlier slips finish promptly.
          // While offline, only run items once to finish local media preparation;
          // never spin on network-bound items until 'online' wakes the queue.
          const ready = this.items
            .filter((item) => {
              if (this.activeControllers.has(item.slipId)) return false;
              const needsLocalPrep = item.files.some((f) => !f.mediaPrepared);
              if (item.status === "QUEUED") {
                const retryReady = item.nextRetryAt === null || item.nextRetryAt <= now;
                return retryReady && (needsLocalPrep || canReachNetwork);
              }
              if (item.status === "STORED" || item.status === "REGISTERED") {
                return canReachNetwork;
              }
              return false;
            })
            .sort((a, b) => a.createdAt - b.createdAt);

          for (const candidate of ready.slice(0, room)) {
            void this.runSlipWithLock(candidate.slipId);
          }
        } while (this.pumpAgain);
      } finally {
        this.pumping = false;
      }
    })();
  }

  private async runSlipWithLock(slipId: string): Promise<void> {
    if (this.activeControllers.has(slipId)) return;
    const prevRun = this.activeRuns.get(slipId);
    const controller = new AbortController();
    this.activeControllers.set(slipId, controller);

    const exec = async () => {
      try {
        if (prevRun) {
          await prevRun.catch(() => undefined);
        }
        if (controller.signal.aborted) return;
        await this.processSlip(slipId, controller.signal);
      } finally {
        if (this.activeControllers.get(slipId) === controller) {
          this.activeControllers.delete(slipId);
        }
        this.pumpQueue();
      }
    };

    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    const runPromise = (async () => {
      if (locks?.request) {
        await locks.request(`kbm-slip-upload:${slipId}`, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            // Another browser tab owns this slip right now.
            if (this.activeControllers.get(slipId) === controller) {
              this.activeControllers.delete(slipId);
            }
            return;
          }
          await exec();
        });
      } else {
        await exec();
      }
    })().finally(() => {
      if (this.activeRuns.get(slipId) === runPromise) {
        this.activeRuns.delete(slipId);
      }
    });
    this.activeRuns.set(slipId, runPromise);
    await runPromise;
  }

  private async processSlip(slipId: string, signal: AbortSignal): Promise<void> {
    const initial = await this.db.getUpload(slipId);
    if (!initial || initial.status === "COMPLETED" || initial.status === "PAUSED") return;
    let record: LocalSlipUploadRecord = initial;

    const mutateActive = (
      mutator: (
        current: LocalSlipUploadRecord,
      ) => LocalSlipUploadRecord | null | Promise<LocalSlipUploadRecord | null>,
      broadcast = true,
    ) =>
      this.mutateSlipRecord(slipId, mutator, {
        broadcast,
        guardSignal: signal,
        blockPausedOrCompleted: true,
      });

    try {
      // 1. Prepare media locally (works even while offline!).
      const preparedFiles = new Map<
        number,
        { uploadSize: number; uploadMimeType: string; hasPreview: boolean; checksumSha256: string }
      >();
      for (let i = 0; i < record.files.length; i++) {
        if (signal.aborted) return;
        const f = record.files[i]!;
        if (f.mediaPrepared && f.checksumSha256) continue;

        const orig = await this.db.getBlob(slipId, f.fileIndex, "original");
        if (!orig) {
          throw new ApiClientError(400, "missing-local-file", `Original file "${f.originalName}" is no longer available locally.`);
        }
        const fileObj = orig instanceof File ? orig : new File([orig], f.originalName, { type: f.originalMimeType });
        const prepared = await prepareSlipMedia(fileObj);
        if (signal.aborted) return;

        await this.db.putBlob(slipId, f.fileIndex, "upload", prepared.uploadBlob);
        if (prepared.previewBlob) {
          await this.db.putBlob(slipId, f.fileIndex, "preview", prepared.previewBlob);
        }

        preparedFiles.set(f.fileIndex, {
          uploadSize: prepared.uploadSize,
          uploadMimeType: prepared.uploadMimeType,
          hasPreview: Boolean(prepared.previewBlob),
          checksumSha256: prepared.checksumSha256,
        });
      }

      if (preparedFiles.size > 0 || !record.contentFingerprint) {
        const updated = await mutateActive((latest) => {
          latest.files = latest.files.map((f) => {
            const p = preparedFiles.get(f.fileIndex);
            return p ? { ...f, ...p, mediaPrepared: true } : f;
          });
          latest.contentFingerprint = buildContentFingerprint(
            latest.files.map((f) => f.checksumSha256 ?? ""),
          );
          latest.totalBytes = Math.max(1, latest.files.reduce((s, f) => s + f.uploadSize, 0));
          latest.uploadedBytes = latest.files.reduce((s, f) => s + Math.min(f.uploadSize, f.bytesUploaded), 0);
          latest.progressPct = computeOverallProgressPct(latest.uploadedBytes, latest.totalBytes, latest.status);
          return latest;
        });
        if (!updated) return;
        record = updated;
      }

      if (signal.aborted) return;

      // Check local queue/recent duplicates before hitting server.
      if (!record.allowDuplicate && !record.dbInitialized && record.contentFingerprint) {
        const dupLocal = this.items.find(
          (other) =>
            other.slipId !== record!.slipId &&
            other.contentFingerprint === record!.contentFingerprint &&
            (other.status === "COMPLETED" || other.status === "UPLOADING" || other.status === "STORED" || other.status === "REGISTERED"),
        );
        if (dupLocal) {
          await mutateActive((latest) => {
            latest.status = "NEEDS_ATTENTION";
            latest.errorCode = "DUPLICATE_SLIP";
            latest.duplicateSlipId = dupLocal.serverSlipNo ? dupLocal.slipId : null;
            latest.duplicateSlipNo = dupLocal.serverSlipNo;
            latest.needsAttentionReason = dupLocal.serverSlipNo
              ? `This slip looks identical to ${dupLocal.serverSlipNo}.`
              : "This slip looks identical to another upload in progress.";
            return latest;
          });
          return;
        }
      }

      // 2. If offline, wait peacefully in QUEUED ("Waiting for internet") without losing retries.
      if (!this.online || !isOnline()) {
        this.online = isOnline();
        await mutateActive((latest) => {
          latest.status = "QUEUED";
          latest.nextRetryAt = null;
          return latest;
        });
        return;
      }

      if (signal.aborted) return;

      // 3. Create unique database record BEFORE starting file transfer.
      if (!record.dbInitialized) {
        const initRes = await apiFetch<ServerUploadSnapshot>("/api/slips/uploads/init", {
          method: "POST",
          body: {
            slipId: record.slipId,
            idempotencyKey: record.idempotencyKey,
            customerName: record.customerName || undefined,
            vehicleNo: record.vehicleNo || undefined,
            notes: record.notes || undefined,
            contentFingerprint: record.contentFingerprint || undefined,
            allowDuplicate: record.allowDuplicate,
            files: record.files.map((f) => ({
              fileIndex: f.fileIndex,
              fileType: f.fileType,
              mimeType: f.uploadMimeType,
              originalName: f.originalName,
              originalSize: f.originalSize,
              uploadSize: f.uploadSize,
              checksumSha256: f.checksumSha256!,
              hasPreview: f.hasPreview,
            })),
          },
        });
        const applied = await this.applyServerSnapshot(initRes, signal);
        if (!applied || applied.status === "COMPLETED" || applied.status === "PAUSED") return;
        record = applied;
      }

      if (signal.aborted) return;

      // 4. Transition to UPLOADING and upload files via TUS resumable protocol.
      if (record.status !== "STORED" && record.status !== "REGISTERED") {
        const uploadingRecord = await mutateActive((latest) => {
          latest.status = "UPLOADING";
          latest.nextRetryAt = null;
          latest.lastError = null;
          return latest;
        });
        if (!uploadingRecord) return;
        record = uploadingRecord;
        void this.syncServerState(record, "UPLOADING").catch(() => undefined);

        const { url: supabaseUrl, publishableKey } = supabasePublicConfig();
        const tusEndpoint = `${supabaseUrl}/storage/v1/upload/resumable`;
        const supabase = getSupabase();

        const getAccessToken = async () => {
          const { data } = await supabase.auth.getSession();
          return data.session?.access_token ?? null;
        };
        const refreshAccessToken = async () => {
          const { data, error } = await supabase.auth.refreshSession();
          if (error || !data.session?.access_token) return null;
          return data.session.access_token;
        };

        for (let i = 0; i < record.files.length; i++) {
          if (signal.aborted) return;
          const fileMeta = record.files[i]!;
          if (fileMeta.fileStatus === "STORED" || fileMeta.fileStatus === "COMPLETED") {
            continue;
          }
          if (!fileMeta.storagePath) {
            throw new ApiClientError(500, "missing-storage-path", "Storage path was not initialized.");
          }

          // Upload separate small preview image first (best-effort) so thumbnails load fast.
          if (fileMeta.hasPreview && fileMeta.previewPath && !fileMeta.previewUploaded) {
            const previewBlob = await this.db.getBlob(slipId, fileMeta.fileIndex, "preview");
            if (previewBlob) {
              try {
                await uploadFileResumable({
                  endpoint: tusEndpoint,
                  bucketName: BUCKETS.slipUploads,
                  objectName: fileMeta.previewPath,
                  contentType: "image/webp",
                  file: previewBlob,
                  apikey: publishableKey,
                  existingUploadUrl: null,
                  signal,
                  getAccessToken,
                  refreshAccessToken,
                  transport: this.transport,
                  onAlreadyExists: async () => true,
                });
                const afterPreview = await mutateActive((latest) => {
                  if (!latest.files[i]) return null;
                  latest.files[i] = { ...latest.files[i]!, previewUploaded: true };
                  return latest;
                }, false);
                if (!afterPreview) return;
                record = afterPreview;
              } catch (previewErr) {
                if (isAuthError(previewErr) || (previewErr instanceof TusUploadError && previewErr.kind === "ABORTED")) {
                  throw previewErr;
                }
                // Preview is optional optimization; main slip upload proceeds cleanly.
              }
            }
          }

          if (signal.aborted) return;

          const uploadBlob =
            (await this.db.getBlob(slipId, fileMeta.fileIndex, "upload")) ??
            (await this.db.getBlob(slipId, fileMeta.fileIndex, "original"));
          if (!uploadBlob) {
            throw new ApiClientError(400, "missing-local-file", `Upload data for "${fileMeta.originalName}" was not found locally.`);
          }

          const startedFile = await mutateActive((latest) => {
            if (!latest.files[i]) return null;
            latest.files[i] = { ...latest.files[i]!, fileStatus: "UPLOADING", errorMessage: null };
            return latest;
          }, false);
          if (!startedFile) return;
          record = startedFile;

          try {
            const res = await uploadFileResumable({
              endpoint: tusEndpoint,
              bucketName: BUCKETS.slipUploads,
              objectName: fileMeta.storagePath,
              contentType: fileMeta.uploadMimeType,
              file: uploadBlob,
              apikey: publishableKey,
              existingUploadUrl: fileMeta.tusUploadUrl,
              signal,
              getAccessToken,
              refreshAccessToken,
              transport: this.transport,
              onSessionCreated: async (tusUrl) => {
                const updatedSession = await mutateActive((latest) => {
                  if (!latest.files[i]) return null;
                  latest.files[i] = { ...latest.files[i]!, tusUploadUrl: tusUrl };
                  return latest;
                }, false);
                if (updatedSession) {
                  record = updatedSession;
                  void this.syncServerState(updatedSession, "UPLOADING").catch(() => undefined);
                }
              },
              onProgress: (bytesUploaded) => {
                if (!signal.aborted) {
                  this.updateInMemoryProgress(slipId, fileMeta.fileIndex, bytesUploaded);
                }
              },
              onChunkCommitted: async (offset) => {
                const updatedChunk = await mutateActive((latest) => {
                  if (!latest.files[i]) return null;
                  latest.files[i] = { ...latest.files[i]!, bytesUploaded: offset };
                  latest.uploadedBytes = latest.files.reduce((s, x) => s + Math.min(x.uploadSize, x.bytesUploaded), 0);
                  latest.progressPct = computeOverallProgressPct(latest.uploadedBytes, latest.totalBytes, latest.status);
                  return latest;
                }, false);
                if (updatedChunk) record = updatedChunk;
              },
              onAlreadyExists: async () => {
                const recRes = await apiFetch<{ uploads: ServerUploadSnapshot[] }>("/api/slips/uploads/reconcile", {
                  method: "POST",
                  body: { slipIds: [slipId] },
                }).catch(() => null);
                const snap = recRes?.uploads?.[0];
                const sf = snap?.files.find((x) => x.file_index === fileMeta.fileIndex);
                return Boolean(sf?.stored_in_storage);
              },
            });

            const storedFile = await mutateActive((latest) => {
              if (!latest.files[i]) return null;
              latest.files[i] = {
                ...latest.files[i]!,
                tusUploadUrl: res.uploadUrl || latest.files[i]!.tusUploadUrl,
                bytesUploaded: fileMeta.uploadSize,
                fileStatus: "STORED",
                errorMessage: null,
              };
              latest.uploadedBytes = latest.files.reduce((s, x) => s + Math.min(x.uploadSize, x.bytesUploaded), 0);
              latest.progressPct = computeOverallProgressPct(latest.uploadedBytes, latest.totalBytes, latest.status);
              return latest;
            }, false);
            if (!storedFile) return;
            record = storedFile;
          } catch (fileErr) {
            if (fileErr instanceof TusUploadError && fileErr.kind === "SESSION_EXPIRED") {
              // TUS session expired on server; clear tusUploadUrl so retry starts a fresh session.
              const cleared = await mutateActive((latest) => {
                if (!latest.files[i]) return null;
                latest.files[i] = { ...latest.files[i]!, tusUploadUrl: null, bytesUploaded: 0 };
                return latest;
              }, false);
              if (cleared) record = cleared;
            }
            throw fileErr;
          }
        }
      }

      if (signal.aborted) return;

      // 5. Server verifies Storage and registers the loading slip atomically.
      const storedSlip = await mutateActive((latest) => {
        latest.status = "STORED";
        latest.progressPct = 99;
        return latest;
      }, false);
      if (!storedSlip) return;
      record = storedSlip;

      const completed = await apiFetch<CompleteUploadResponse>(`/api/slips/uploads/${slipId}/complete`, {
        method: "POST",
        body: { idempotencyKey: record.idempotencyKey },
      });

      await this.withDbLock(slipId, async () => {
        const latest = (await this.db.getUpload(slipId)) ?? record;
        if (latest.status === "PAUSED" || signal.aborted) return;
        await this.finalizeLocalCompletedLocked(latest, completed);
      });
    } catch (err) {
      if (signal.aborted || (err instanceof TusUploadError && err.kind === "ABORTED")) {
        return;
      }
      await this.handleProcessingError(slipId, err);
    }
  }

  private async handleProcessingError(slipId: string, err: unknown): Promise<void> {
    let syncFailedStatus: "FAILED" | "NEEDS_ATTENTION" | null = null;
    const updated = await this.mutateSlipRecord(
      slipId,
      (current) => {
        if (current.status === "COMPLETED" || current.status === "PAUSED") return null;

        // 1. Auth expiration -> NEEDS_ATTENTION (preserve all local files & TUS session!).
        if (isAuthError(err)) {
          current.status = "NEEDS_ATTENTION";
          current.errorCode = "AUTH_EXPIRED";
          current.needsAttentionReason = "Your session expired. Sign in again to resume this upload.";
          current.lastError = current.needsAttentionReason;
          current.nextRetryAt = null;
          return current;
        }

        // 2. Duplicate slip detected by server -> NEEDS_ATTENTION with existing slip reference.
        if (err instanceof ApiClientError && err.code === "duplicate-slip") {
          const details = (err.details ?? {}) as { existing_id?: string; existing_slip_no?: string };
          current.status = "NEEDS_ATTENTION";
          current.errorCode = "DUPLICATE_SLIP";
          current.duplicateSlipId = details.existing_id ?? null;
          current.duplicateSlipNo = details.existing_slip_no ?? null;
          current.needsAttentionReason = err.message;
          current.lastError = err.message;
          current.nextRetryAt = null;
          return current;
        }

        // 3. Offline or transient network/server error -> wait for internet or exponential backoff retry.
        const transient =
          !isOnline() ||
          (err instanceof TusUploadError && (err.kind === "NETWORK" || err.kind === "SESSION_EXPIRED")) ||
          isRetryableApiError(err);

        if (transient) {
          if (!isOnline()) {
            this.online = false;
            current.status = "QUEUED";
            current.nextRetryAt = null;
            current.errorCode = "OFFLINE";
            current.lastError = "Waiting for internet connection.";
            return current;
          }

          if (current.retryCount < MAX_UPLOAD_RETRY_ATTEMPTS) {
            const delay = computeRetryDelayMs(current.retryCount);
            current.retryCount += 1;
            current.status = "QUEUED";
            current.errorCode = "NETWORK";
            current.lastError = err instanceof Error ? err.message : "Network interruption. Retrying...";
            current.nextRetryAt = nowMs() + delay;
            return current;
          }

          current.status = "FAILED";
          current.errorCode = "NETWORK";
          current.lastError = err instanceof Error ? err.message : "Upload failed after retries. Tap Retry to continue.";
          current.nextRetryAt = null;
          syncFailedStatus = "FAILED";
          return current;
        }

        // 4. Non-retryable validation or conflict error -> NEEDS_ATTENTION.
        current.status = "NEEDS_ATTENTION";
        current.errorCode = err instanceof ApiClientError && err.status === 409 ? "CONFLICT" : "VALIDATION";
        current.needsAttentionReason = err instanceof Error ? err.message : "Upload needs your attention.";
        current.lastError = current.needsAttentionReason;
        current.nextRetryAt = null;
        syncFailedStatus = "NEEDS_ATTENTION";
        return current;
      },
    );

    if (!updated) return;

    if (updated.status === "QUEUED" && updated.nextRetryAt !== null) {
      const delay = Math.max(0, updated.nextRetryAt - nowMs());
      const existingTimer = this.retryTimers.get(slipId);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        this.retryTimers.delete(slipId);
        void (async () => {
          await this.mutateSlipRecord(slipId, (existing) => {
            if (existing.status !== "QUEUED") return null;
            existing.nextRetryAt = null;
            return existing;
          }, { broadcast: false });
          await this.reconcileAndPump();
        })();
      }, delay);
      this.retryTimers.set(slipId, timer);
    }

    if (syncFailedStatus && updated.dbInitialized && this.online) {
      void this.syncServerState(updated, syncFailedStatus).catch(() => undefined);
    }
  }

  private async syncServerState(
    record: LocalSlipUploadRecord,
    status: "QUEUED" | "UPLOADING" | "PAUSED" | "FAILED" | "NEEDS_ATTENTION",
  ): Promise<void> {
    if (!record.dbInitialized || !this.online) return;
    await apiFetch(`/api/slips/uploads/${record.slipId}/state`, {
      method: "POST",
      body: {
        uploadStatus: status,
        error: record.lastError ?? undefined,
        files: record.files.map((f) => ({
          fileIndex: f.fileIndex,
          uploadStatus: f.fileStatus === "COMPLETED" || f.fileStatus === "STORED" || f.fileStatus === "REGISTERED" ? status : f.fileStatus,
          bytesUploaded: f.bytesUploaded,
          ...(f.tusUploadUrl ? { tusUploadUrl: f.tusUploadUrl } : {}),
          errorMessage: f.errorMessage,
        })),
      },
    });
  }
}

export const slipUploadManager = new SlipUploadManager();
