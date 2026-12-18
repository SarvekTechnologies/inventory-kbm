"use client";

import type { SlipUploadErrorCode, SlipUploadLifecycleStatus } from "@/shared/slip-uploads";

export interface LocalUploadFileMeta {
  fileIndex: number;
  clientFileId: string;
  originalName: string;
  originalSize: number;
  originalMimeType: string;
  fileType: "image" | "pdf";
  mediaPrepared: boolean;
  uploadSize: number;
  uploadMimeType: string;
  hasPreview: boolean;
  checksumSha256: string | null;
  storagePath: string | null;
  previewPath: string | null;
  tusUploadUrl: string | null;
  previewUploaded: boolean;
  bytesUploaded: number;
  fileStatus: SlipUploadLifecycleStatus;
  errorMessage: string | null;
}

export interface LocalSlipUploadRecord {
  slipId: string;
  idempotencyKey: string;
  staffId: string;
  staffName: string;
  area: "admin" | "staff";
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  serverSlipNo: string | null;
  serverVersion: number | null;
  customerName: string;
  vehicleNo: string;
  notes: string;
  allowDuplicate: boolean;
  contentFingerprint: string | null;
  status: SlipUploadLifecycleStatus;
  progressPct: number;
  totalBytes: number;
  uploadedBytes: number;
  retryCount: number;
  nextRetryAt: number | null;
  lastError: string | null;
  errorCode: SlipUploadErrorCode | null;
  needsAttentionReason: string | null;
  duplicateSlipId: string | null;
  duplicateSlipNo: string | null;
  dbInitialized: boolean;
  files: LocalUploadFileMeta[];
}

export type BlobKind = "original" | "upload" | "preview";

interface FileBlobEntry {
  blobKey: string;
  slipId: string;
  kind: BlobKind;
  blob: Blob;
  mimeType: string;
  size: number;
  updatedAt: number;
}

const DB_NAME = "kbm-slip-uploads";
const DB_VERSION = 1;
const STORE_UPLOADS = "uploads";
const STORE_BLOBS = "file_blobs";

export function blobKeyFor(slipId: string, fileIndex: number, kind: BlobKind): string {
  return `${slipId}:${fileIndex}:${kind}`;
}

export class SlipUploadDb {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private memoryUploads = new Map<string, LocalSlipUploadRecord>();
  private memoryBlobs = new Map<string, FileBlobEntry>();

  constructor(private readonly factory?: IDBFactory) {}

  private getFactory(): IDBFactory | null {
    if (this.factory) return this.factory;
    if (typeof indexedDB !== "undefined") return indexedDB;
    return null;
  }

  private async open(): Promise<IDBDatabase | null> {
    const idb = this.getFactory();
    if (!idb) return null;
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_UPLOADS)) {
            const store = db.createObjectStore(STORE_UPLOADS, { keyPath: "slipId" });
            store.createIndex("by_staff", "staffId", { unique: false });
            store.createIndex("by_status", "status", { unique: false });
            store.createIndex("by_created", "createdAt", { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_BLOBS)) {
            const blobStore = db.createObjectStore(STORE_BLOBS, { keyPath: "blobKey" });
            blobStore.createIndex("by_slip", "slipId", { unique: false });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.dbPromise = null;
          reject(req.error ?? new Error("Could not open local upload database."));
        };
      });
    }
    return this.dbPromise;
  }

  /**
   * Atomically persists the upload metadata record AND all original File blobs
   * in a single IndexedDB transaction immediately on selection/submit.
   */
  async saveNewUploadWithOriginals(record: LocalSlipUploadRecord, originals: readonly File[]): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memoryUploads.set(record.slipId, structuredClone(record));
      originals.forEach((file, i) => {
        const key = blobKeyFor(record.slipId, i, "original");
        this.memoryBlobs.set(key, {
          blobKey: key,
          slipId: record.slipId,
          kind: "original",
          blob: file,
          mimeType: file.type,
          size: file.size,
          updatedAt: Date.now(),
        });
      });
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_UPLOADS, STORE_BLOBS], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not save slip draft locally."));
      tx.onabort = () => reject(tx.error ?? new Error("Local draft save was aborted."));

      tx.objectStore(STORE_UPLOADS).put(record);
      const blobStore = tx.objectStore(STORE_BLOBS);
      const now = Date.now();
      originals.forEach((file, i) => {
        const entry: FileBlobEntry = {
          blobKey: blobKeyFor(record.slipId, i, "original"),
          slipId: record.slipId,
          kind: "original",
          blob: file,
          mimeType: file.type,
          size: file.size,
          updatedAt: now,
        };
        blobStore.put(entry);
      });
    });
  }

  async putUpload(record: LocalSlipUploadRecord): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memoryUploads.set(record.slipId, structuredClone(record));
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_UPLOADS, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not update local upload state."));
      tx.objectStore(STORE_UPLOADS).put(record);
    });
  }

  async getUpload(slipId: string): Promise<LocalSlipUploadRecord | null> {
    const db = await this.open();
    if (!db) {
      const hit = this.memoryUploads.get(slipId);
      return hit ? structuredClone(hit) : null;
    }
    return await new Promise<LocalSlipUploadRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_UPLOADS, "readonly");
      const req = tx.objectStore(STORE_UPLOADS).get(slipId);
      req.onsuccess = () => resolve((req.result as LocalSlipUploadRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Could not read local upload."));
    });
  }

  async listByStaff(staffId: string): Promise<LocalSlipUploadRecord[]> {
    const db = await this.open();
    if (!db) {
      return [...this.memoryUploads.values()]
        .filter((u) => u.staffId === staffId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((u) => structuredClone(u));
    }
    return await new Promise<LocalSlipUploadRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_UPLOADS, "readonly");
      const index = tx.objectStore(STORE_UPLOADS).index("by_staff");
      const req = index.getAll(IDBKeyRange.only(staffId));
      req.onsuccess = () => {
        const rows = (req.result as LocalSlipUploadRecord[] | undefined) ?? [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error ?? new Error("Could not list local uploads."));
    });
  }

  async putBlob(slipId: string, fileIndex: number, kind: BlobKind, blob: Blob): Promise<void> {
    const entry: FileBlobEntry = {
      blobKey: blobKeyFor(slipId, fileIndex, kind),
      slipId,
      kind,
      blob,
      mimeType: blob.type,
      size: blob.size,
      updatedAt: Date.now(),
    };
    const db = await this.open();
    if (!db) {
      this.memoryBlobs.set(entry.blobKey, entry);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not store prepared file locally."));
      tx.objectStore(STORE_BLOBS).put(entry);
    });
  }

  async getBlob(slipId: string, fileIndex: number, kind: BlobKind): Promise<Blob | null> {
    const key = blobKeyFor(slipId, fileIndex, kind);
    const db = await this.open();
    if (!db) {
      return this.memoryBlobs.get(key)?.blob ?? null;
    }
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, "readonly");
      const req = tx.objectStore(STORE_BLOBS).get(key);
      req.onsuccess = () => resolve(((req.result as FileBlobEntry | undefined)?.blob) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Could not read local file."));
    });
  }

  /**
   * Deletes all stored file blobs for a slip. Must ONLY be called after server
   * confirmation (COMPLETED) or explicit cancellation/discard by the user.
   */
  async deleteBlobsForSlip(slipId: string): Promise<void> {
    const db = await this.open();
    if (!db) {
      for (const [k, v] of this.memoryBlobs.entries()) {
        if (v.slipId === slipId) this.memoryBlobs.delete(k);
      }
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not delete local blobs."));
      const store = tx.objectStore(STORE_BLOBS);
      const index = store.index("by_slip");
      const req = index.openCursor(IDBKeyRange.only(slipId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
    });
  }

  async deleteUploadAndBlobs(slipId: string): Promise<void> {
    const db = await this.open();
    if (!db) {
      this.memoryUploads.delete(slipId);
      await this.deleteBlobsForSlip(slipId);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_UPLOADS, STORE_BLOBS], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not delete local upload record."));
      tx.objectStore(STORE_UPLOADS).delete(slipId);
      const index = tx.objectStore(STORE_BLOBS).index("by_slip");
      const req = index.openCursor(IDBKeyRange.only(slipId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
    });
  }

  /** Removes stale COMPLETED summary entries beyond `keepRecent` or `maxAgeMs`. */
  async pruneCompleted(staffId: string, keepRecent = 8, maxAgeMs = 24 * 60 * 60 * 1000): Promise<void> {
    const list = await this.listByStaff(staffId);
    const completed = list.filter((u) => u.status === "COMPLETED");
    const cutoff = Date.now() - maxAgeMs;
    const toRemove = completed.filter((u, idx) => idx >= keepRecent || (u.completedAt ?? u.updatedAt) < cutoff);
    for (const item of toRemove) {
      await this.deleteUploadAndBlobs(item.slipId);
    }
  }
}

export const slipUploadDb = new SlipUploadDb();
