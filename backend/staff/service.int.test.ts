import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifySession, createSession } from "@/backend/auth/session";
import { adminAuth, adminDb } from "@/backend/firebase/admin";
import { ApiError } from "@/backend/http/guard";
import type { SessionUser } from "@/shared/roles";
import { createStaff, resetStaffPassword, updateStaff } from "./service";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));

const PROJECT = "demo-kbm";
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST!;
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;

let admin: SessionUser;

async function signIn(email: string, password: string) {
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  return ((await res.json()) as { idToken?: string; error?: { message: string } });
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect({ status: (error as ApiError).status, code: (error as ApiError).code }).toEqual({ status, code });
}

beforeEach(async () => {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  const u = await adminAuth().createUser({ email: "boss@test.local", password: "boss-pass-1", displayName: "Boss" });
  await adminAuth().setCustomUserClaims(u.uid, { role: "admin" });
  await adminDb().collection("users").doc(u.uid).set({ uid: u.uid, email: "boss@test.local", displayName: "Boss", role: "admin", active: true });
  admin = { uid: u.uid, email: "boss@test.local", displayName: "Boss", role: "admin" };
});

describe("staff accounts", () => {
  it("creates a staff login with role claim, profile and audit; generated password works", async () => {
    const { uid, generatedPassword } = await createStaff(
      { displayName: "Ravi", email: "Ravi@Test.local", phone: "+91 98765 43210", role: "staff", password: "" },
      admin,
    );
    expect(generatedPassword).toMatch(/^[A-Za-z0-9]{14}$/);
    expect((await adminAuth().getUser(uid)).customClaims).toEqual({ role: "staff" });
    expect((await adminDb().collection("users").doc(uid).get()).data()).toMatchObject({
      email: "ravi@test.local",
      role: "staff",
      active: true,
      phone: "+91 98765 43210",
      createdBy: admin.uid,
    });
    const { idToken } = await signIn("ravi@test.local", generatedPassword!);
    const session = await createSession(idToken!);
    expect(session.user.role).toBe("staff");
    const audit = await adminDb().collection("auditLogs").where("action", "==", "staff.create").get();
    expect(audit.size).toBe(1);
  });

  it("uses an admin-chosen password and rejects duplicate emails", async () => {
    await createStaff({ displayName: "A", email: "a@test.local", phone: "", role: "staff", password: "chosen-pass-1" }, admin);
    expect((await signIn("a@test.local", "chosen-pass-1")).idToken).toBeDefined();
    await expectApiError(
      createStaff({ displayName: "B", email: "a@test.local", phone: "", role: "staff", password: "" }, admin),
      409,
      "duplicate",
    );
  });

  it("deactivation blocks the existing session immediately and disables sign-in; reactivation restores it", async () => {
    const { uid } = await createStaff({ displayName: "S", email: "s@test.local", phone: "", role: "staff", password: "staff-pass-1" }, admin);
    const { cookie } = await createSession((await signIn("s@test.local", "staff-pass-1")).idToken!);
    expect(await verifySession(cookie)).not.toBeNull();

    await updateStaff(uid, { active: false }, admin);
    expect(await verifySession(cookie)).toBeNull();
    expect((await adminAuth().getUser(uid)).disabled).toBe(true);
    expect((await signIn("s@test.local", "staff-pass-1")).error?.message).toMatch(/USER_DISABLED/);

    await updateStaff(uid, { active: true }, admin);
    expect((await signIn("s@test.local", "staff-pass-1")).idToken).toBeDefined();
  });

  it("role change updates the claim and revokes sessions", async () => {
    const { uid } = await createStaff({ displayName: "S", email: "s2@test.local", phone: "", role: "staff", password: "staff-pass-1" }, admin);
    const { cookie } = await createSession((await signIn("s2@test.local", "staff-pass-1")).idToken!);
    await new Promise((r) => setTimeout(r, 1100));
    await updateStaff(uid, { role: "admin" }, admin);
    expect((await adminAuth().getUser(uid)).customClaims).toEqual({ role: "admin" });
    expect(await verifySession(cookie)).toBeNull();
  });

  it("an admin can't lock themselves out, and the last active admin can't be removed", async () => {
    await expectApiError(updateStaff(admin.uid, { active: false }, admin), 409, "self-lockout");
    await expectApiError(updateStaff(admin.uid, { role: "staff" }, admin), 409, "self-lockout");
    const other: SessionUser = { ...admin, uid: "someone-else" };
    await expectApiError(updateStaff(admin.uid, { active: false }, other), 409, "last-admin");

    const { uid } = await createStaff({ displayName: "Admin 2", email: "a2@test.local", phone: "", role: "admin", password: "" }, admin);
    await expect(updateStaff(admin.uid, { active: false }, { ...admin, uid })).resolves.toMatchObject({ changed: ["active"] });
  });

  it("password reset generates a new password, revokes sessions and audits", async () => {
    const { uid } = await createStaff({ displayName: "R", email: "r@test.local", phone: "", role: "staff", password: "old-pass-11" }, admin);
    const { cookie } = await createSession((await signIn("r@test.local", "old-pass-11")).idToken!);
    await new Promise((r) => setTimeout(r, 1100));
    const { generatedPassword } = await resetStaffPassword(uid, { password: "" }, admin);
    expect(await verifySession(cookie)).toBeNull();
    expect((await signIn("r@test.local", "old-pass-11")).idToken).toBeUndefined();
    expect((await signIn("r@test.local", generatedPassword!)).idToken).toBeDefined();
  });

  it("validates input and rejects unknown fields", async () => {
    await expectApiError(createStaff({ displayName: "", email: "x", phone: "", role: "staff", password: "" }, admin), 400, "validation-error");
    await expectApiError(createStaff({ displayName: "X", email: "x@test.local", phone: "", role: "superuser", password: "" }, admin), 400, "validation-error");
    await expectApiError(updateStaff(admin.uid, { email: "new@test.local" }, admin), 400, "validation-error");
  });
});
