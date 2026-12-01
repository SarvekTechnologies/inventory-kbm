import { afterEach, describe, expect, it, vi } from "vitest";

describe("getServerEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load() {
    const mod = await import("./env");
    return mod.getServerEnv();
  }

  it("uses ADC when no service-account values are given", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "demo");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
    vi.stubEnv("FIREBASE_CLIENT_EMAIL", "");
    vi.stubEnv("FIREBASE_PRIVATE_KEY", "");
    vi.stubEnv("SESSION_MAX_AGE_DAYS", "");
    const env = await load();
    expect(env.FIREBASE_CLIENT_EMAIL).toBeUndefined();
    expect(env.SESSION_MAX_AGE_DAYS).toBe(5);
  });

  it("unescapes newlines in the private key", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "demo");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
    vi.stubEnv("FIREBASE_CLIENT_EMAIL", "sa@demo.iam.gserviceaccount.com");
    vi.stubEnv("FIREBASE_PRIVATE_KEY", "-----BEGIN-----\\nabc\\n-----END-----");
    const env = await load();
    expect(env.FIREBASE_PRIVATE_KEY).toBe("-----BEGIN-----\nabc\n-----END-----");
  });

  it("rejects a half-configured service account", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "demo");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
    vi.stubEnv("FIREBASE_CLIENT_EMAIL", "sa@demo.iam.gserviceaccount.com");
    vi.stubEnv("FIREBASE_PRIVATE_KEY", "");
    await expect(load()).rejects.toThrow(/must be set together/);
  });

  it("rejects an out-of-range session lifetime", async () => {
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "demo");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
    vi.stubEnv("SESSION_MAX_AGE_DAYS", "30");
    await expect(load()).rejects.toThrow(/SESSION_MAX_AGE_DAYS/);
  });
});
