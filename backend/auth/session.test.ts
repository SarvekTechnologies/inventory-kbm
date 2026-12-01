import { describe, expect, it } from "vitest";
import { isRecentSignIn, RECENT_SIGN_IN_SECONDS } from "@/backend/auth/session";

describe("isRecentSignIn", () => {
  const now = 1_800_000_000_000;
  const nowSec = now / 1000;

  it("accepts a sign-in within the window", () => {
    expect(isRecentSignIn(nowSec, now)).toBe(true);
    expect(isRecentSignIn(nowSec - RECENT_SIGN_IN_SECONDS, now)).toBe(true);
  });

  it("rejects an old sign-in", () => {
    expect(isRecentSignIn(nowSec - RECENT_SIGN_IN_SECONDS - 1, now)).toBe(false);
  });

  it("tolerates small clock skew but not far-future times", () => {
    expect(isRecentSignIn(nowSec + 30, now)).toBe(true);
    expect(isRecentSignIn(nowSec + 120, now)).toBe(false);
  });
});
