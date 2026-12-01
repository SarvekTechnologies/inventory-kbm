import { beforeEach, describe, expect, it } from "vitest";
import { adminAuth, adminDb } from "@/backend/firebase/admin";
import { AuthError, createSession, verifySession } from "@/backend/auth/session";

/**
 * Runs against the Auth + Firestore emulators (npm run test:integration).
 */
const PROJECT = "demo-kbm";
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST!;
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const PASSWORD = "correct-horse-42";

async function resetEmulators() {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {
    method: "DELETE",
  });
}

/** Signs in through the emulator REST API, like the browser SDK would. */
async function signIn(email: string): Promise<string> {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
    },
  );
  const body = (await res.json()) as { idToken?: string };
  if (!body.idToken) throw new Error(`sign-in failed: ${JSON.stringify(body)}`);
  return body.idToken;
}

interface SeedOptions {
  role?: string | null;
  profile?: { role: string; active: boolean } | null;
}

async function seedUser(email: string, { role = "staff", profile }: SeedOptions = {}) {
  const user = await adminAuth().createUser({ email, password: PASSWORD, displayName: "Test User" });
  if (role) await adminAuth().setCustomUserClaims(user.uid, { role });
  const doc = profile === undefined ? (role ? { role, active: true } : null) : profile;
  if (doc) {
    await adminDb()
      .collection("users")
      .doc(user.uid)
      .set({ uid: user.uid, email, displayName: "Test User", ...doc });
  }
  return user.uid;
}

async function expectAuthError(promise: Promise<unknown>, code: string, status: number) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AuthError);
  expect((error as AuthError).code).toBe(code);
  expect((error as AuthError).status).toBe(status);
}

beforeEach(resetEmulators);

describe("createSession", () => {
  it("issues a session cookie for an active admin and records the login", async () => {
    const uid = await seedUser("admin@test.local", { role: "admin" });
    const { cookie, maxAgeSeconds, user } = await createSession(await signIn("admin@test.local"));

    expect(cookie.length).toBeGreaterThan(20);
    expect(maxAgeSeconds).toBe(5 * 24 * 60 * 60);
    expect(user).toMatchObject({ uid, role: "admin", displayName: "Test User", email: "admin@test.local" });

    const profile = await adminDb().collection("users").doc(uid).get();
    expect(profile.get("lastLoginAt")).toBeDefined();
    const audit = await adminDb().collection("auditLogs").where("actorId", "==", uid).get();
    expect(audit.docs.map((d) => d.get("action"))).toEqual(["auth.login"]);
  });

  it("issues a session for active staff", async () => {
    await seedUser("staff@test.local", { role: "staff" });
    const { user } = await createSession(await signIn("staff@test.local"));
    expect(user.role).toBe("staff");
  });

  it("rejects a garbage token", async () => {
    await expectAuthError(createSession("not-a-token"), "invalid-token", 401);
  });

  it("rejects a user without a role claim", async () => {
    await seedUser("norole@test.local", { role: null });
    await expectAuthError(createSession(await signIn("norole@test.local")), "no-role", 403);
  });

  it("rejects an unknown role claim", async () => {
    await seedUser("weird@test.local", { role: "superuser", profile: { role: "superuser", active: true } });
    await expectAuthError(createSession(await signIn("weird@test.local")), "no-role", 403);
  });

  it("rejects a deactivated profile", async () => {
    await seedUser("off@test.local", { role: "staff", profile: { role: "staff", active: false } });
    await expectAuthError(createSession(await signIn("off@test.local")), "inactive", 403);
  });

  it("rejects a missing profile document", async () => {
    await seedUser("ghost@test.local", { role: "staff", profile: null });
    await expectAuthError(createSession(await signIn("ghost@test.local")), "inactive", 403);
  });

  it("rejects when the claim and the profile role disagree", async () => {
    await seedUser("mismatch@test.local", { role: "admin", profile: { role: "staff", active: true } });
    await expectAuthError(createSession(await signIn("mismatch@test.local")), "inactive", 403);
  });
});

describe("verifySession", () => {
  it("returns the user for a valid cookie", async () => {
    const uid = await seedUser("v@test.local", { role: "staff" });
    const { cookie } = await createSession(await signIn("v@test.local"));
    await expect(verifySession(cookie)).resolves.toMatchObject({ uid, role: "staff" });
  });

  it("returns null for missing or tampered cookies", async () => {
    await expect(verifySession(undefined)).resolves.toBeNull();
    await expect(verifySession("tampered.cookie.value")).resolves.toBeNull();
  });

  it("returns null once the profile is deactivated", async () => {
    const uid = await seedUser("later-off@test.local", { role: "staff" });
    const { cookie } = await createSession(await signIn("later-off@test.local"));
    await adminDb().collection("users").doc(uid).update({ active: false });
    await expect(verifySession(cookie)).resolves.toBeNull();
  });

  it("returns null once the account is disabled", async () => {
    const uid = await seedUser("disabled@test.local", { role: "staff" });
    const { cookie } = await createSession(await signIn("disabled@test.local"));
    await adminAuth().updateUser(uid, { disabled: true });
    await expect(verifySession(cookie)).resolves.toBeNull();
  });

  it("returns null after refresh tokens are revoked", async () => {
    const uid = await seedUser("revoked@test.local", { role: "staff" });
    const { cookie } = await createSession(await signIn("revoked@test.local"));
    // Revocation has one-second granularity.
    await new Promise((r) => setTimeout(r, 1100));
    await adminAuth().revokeRefreshTokens(uid);
    await expect(verifySession(cookie)).resolves.toBeNull();
  });
});
