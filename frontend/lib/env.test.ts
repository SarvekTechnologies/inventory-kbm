import { describe, expect, it } from "vitest";
import { parseClientEnv } from "./env";

const validClient = {
  NEXT_PUBLIC_FIREBASE_API_KEY: "key",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "demo.firebaseapp.com",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "demo",
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "demo.firebasestorage.app",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "123",
  NEXT_PUBLIC_FIREBASE_APP_ID: "1:123:web:abc",
};

describe("parseClientEnv", () => {
  it("accepts a complete config and defaults emulators to off", () => {
    const env = parseClientEnv(validClient);
    expect(env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS).toBe(false);
    expect(env.NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY).toBeUndefined();
  });

  it("treats empty optional values as unset", () => {
    const env = parseClientEnv({
      ...validClient,
      NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY: "",
      NEXT_PUBLIC_USE_FIREBASE_EMULATORS: "",
    });
    expect(env.NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY).toBeUndefined();
    expect(env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS).toBe(false);
  });

  it("parses the emulator flag", () => {
    expect(
      parseClientEnv({ ...validClient, NEXT_PUBLIC_USE_FIREBASE_EMULATORS: "true" })
        .NEXT_PUBLIC_USE_FIREBASE_EMULATORS,
    ).toBe(true);
  });

  it("names every missing required variable", () => {
    expect(() =>
      parseClientEnv({ ...validClient, NEXT_PUBLIC_FIREBASE_API_KEY: "", NEXT_PUBLIC_FIREBASE_APP_ID: undefined }),
    ).toThrow(/NEXT_PUBLIC_FIREBASE_API_KEY.*NEXT_PUBLIC_FIREBASE_APP_ID/);
  });
});
