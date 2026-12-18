import { describe, expect, it } from "vitest";
import {
  BASE_RETRY_DELAY_MS,
  MAX_RETRY_DELAY_MS,
  buildContentFingerprint,
  computeOverallProgressPct,
  computeRetryDelayMs,
  formatFileBytes,
  resolveUploadDisplayState,
} from "./slip-uploads";

describe("slip-uploads shared helpers", () => {
  it("computes bounded exponential backoff with jitter", () => {
    expect(computeRetryDelayMs(0, 0)).toBe(BASE_RETRY_DELAY_MS);
    expect(computeRetryDelayMs(1, 0)).toBe(BASE_RETRY_DELAY_MS * 2);
    expect(computeRetryDelayMs(2, 0)).toBe(BASE_RETRY_DELAY_MS * 4);
    expect(computeRetryDelayMs(10, 0)).toBe(MAX_RETRY_DELAY_MS);
    expect(computeRetryDelayMs(0, 1)).toBe(Math.round(BASE_RETRY_DELAY_MS * 1.2));
  });

  it("maps lifecycle + network + retry state into display states", () => {
    expect(resolveUploadDisplayState({ status: "QUEUED", online: true, nextRetryAt: null, retryCount: 0 })).toBe("UPLOADING");
    expect(resolveUploadDisplayState({ status: "UPLOADING", online: true, nextRetryAt: null, retryCount: 0 })).toBe("UPLOADING");
    expect(resolveUploadDisplayState({ status: "STORED", online: true, nextRetryAt: null, retryCount: 0 })).toBe("UPLOADING");
    expect(resolveUploadDisplayState({ status: "QUEUED", online: false, nextRetryAt: null, retryCount: 0 })).toBe("WAITING_FOR_INTERNET");
    expect(resolveUploadDisplayState({ status: "UPLOADING", online: false, nextRetryAt: null, retryCount: 1 })).toBe("WAITING_FOR_INTERNET");
    expect(resolveUploadDisplayState({ status: "QUEUED", online: true, nextRetryAt: Date.now() + 2000, retryCount: 1 })).toBe("RETRYING");
    expect(resolveUploadDisplayState({ status: "PAUSED", online: false, nextRetryAt: null, retryCount: 0 })).toBe("PAUSED");
    expect(resolveUploadDisplayState({ status: "FAILED", online: true, nextRetryAt: null, retryCount: 6 })).toBe("FAILED");
    expect(resolveUploadDisplayState({ status: "NEEDS_ATTENTION", online: true, nextRetryAt: null, retryCount: 0 })).toBe("NEEDS_ATTENTION");
    expect(resolveUploadDisplayState({ status: "COMPLETED", online: false, nextRetryAt: null, retryCount: 0 })).toBe("COMPLETED");
  });

  it("never reports 100% until COMPLETED", () => {
    expect(computeOverallProgressPct(1000, 1000, "UPLOADING")).toBe(99);
    expect(computeOverallProgressPct(1000, 1000, "STORED")).toBe(99);
    expect(computeOverallProgressPct(1000, 1000, "REGISTERED")).toBe(99);
    expect(computeOverallProgressPct(0, 1000, "COMPLETED")).toBe(100);
    expect(computeOverallProgressPct(500, 1000, "UPLOADING")).toBe(50);
  });

  it("builds deterministic fingerprints and formats file sizes", () => {
    expect(buildContentFingerprint(["ABC ", "def"])).toBe("abc:def");
    expect(formatFileBytes(0)).toBe("0 KB");
    expect(formatFileBytes(45 * 1024)).toBe("45 KB");
    expect(formatFileBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});
