import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// `connection()` needs a live Next.js request scope; it only marks the route
// as request-time, so a no-op stub keeps the rest of next/server real.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
import { createSession } from "@/backend/auth/session";
import { adminAuth, adminDb } from "@/backend/firebase/admin";
import { ApiError, withAuth } from "@/backend/http/guard";

/**
 * Exercises the Route Handler guard against the Auth + Firestore emulators
 * with real session cookies.
 */
const PROJECT = "demo-kbm";
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST!;
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST!;
const ORIGIN = "http://localhost:3000";
const PASSWORD = "guard-test-pass-1";

const cookies: Record<"admin" | "staff", string> = { admin: "", staff: "" };

async function makeUser(email: string, role: "admin" | "staff") {
  const user = await adminAuth().createUser({ email, password: PASSWORD, displayName: role });
  await adminAuth().setCustomUserClaims(user.uid, { role });
  await adminDb().collection("users").doc(user.uid).set({ uid: user.uid, email, displayName: role, role, active: true });
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
    },
  );
  const { idToken } = (await res.json()) as { idToken: string };
  return (await createSession(idToken)).cookie;
}

beforeAll(async () => {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  cookies.admin = await makeUser("guard-admin@test.local", "admin");
  cookies.staff = await makeUser("guard-staff@test.local", "staff");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function req(
  method: string,
  { cookie, origin = ORIGIN, contentType = "application/json", headers = {} }: {
    cookie?: string;
    origin?: string | null;
    contentType?: string | null;
    headers?: Record<string, string>;
  } = {},
) {
  const h: Record<string, string> = { host: "localhost:3000", ...headers };
  if (cookie) h.cookie = `__session=${cookie}`;
  if (origin) h.origin = origin;
  if (contentType && method !== "GET") h["content-type"] = contentType;
  return new NextRequest(`${ORIGIN}/api/test`, {
    method,
    headers: h,
    body: method === "GET" || method === "DELETE" ? undefined : "{}",
  });
}

const ctx = { params: Promise.resolve({}) };
const echo = withAuth("inventory.read", async (_r, { user }) => Response.json({ uid: user.uid, role: user.role }));
const adminOnly = withAuth("slips.finalize", async () => Response.json({ ok: true }));

async function status(res: Response) {
  const body = (await res.json()) as { error?: { code: string } };
  return { status: res.status, code: body.error?.code };
}

describe("withAuth", () => {
  it("401 without a session", async () => {
    expect(await status(await echo(req("GET"), ctx))).toEqual({ status: 401, code: "unauthenticated" });
  });

  it("401 with a forged session", async () => {
    expect(await status(await echo(req("GET", { cookie: "forged" }), ctx))).toMatchObject({ status: 401 });
  });

  it("passes the verified user to the handler", async () => {
    const res = await echo(req("GET", { cookie: cookies.staff }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ role: "staff" });
  });

  it("403 when the role lacks the permission", async () => {
    expect(await status(await adminOnly(req("POST", { cookie: cookies.staff }), ctx))).toEqual({
      status: 403,
      code: "forbidden",
    });
    expect((await adminOnly(req("POST", { cookie: cookies.admin }), ctx)).status).toBe(200);
  });

  it("rejects cross-site or origin-less mutations even with a valid admin session", async () => {
    expect((await adminOnly(req("POST", { cookie: cookies.admin, origin: "https://evil.example" }), ctx)).status).toBe(403);
    expect((await adminOnly(req("POST", { cookie: cookies.admin, origin: null }), ctx)).status).toBe(403);
    expect((await adminOnly(req("DELETE", { cookie: cookies.admin, origin: "https://evil.example" }), ctx)).status).toBe(403);
  });

  it("415 for non-JSON mutation bodies", async () => {
    const res = await adminOnly(req("POST", { cookie: cookies.admin, contentType: "text/plain" }), ctx);
    expect(await status(res)).toEqual({ status: 415, code: "unsupported-media-type" });
  });

  it("maps ApiError from handlers and hides unexpected errors", async () => {
    const conflict = withAuth(null, async () => {
      throw new ApiError(409, "insufficient-stock", "Not enough stock");
    });
    expect(await status(await conflict(req("GET", { cookie: cookies.staff }), ctx))).toEqual({
      status: 409,
      code: "insufficient-stock",
    });

    const boom = withAuth(null, async () => {
      throw new Error("db exploded: secret detail");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await boom(req("GET", { cookie: cookies.staff }), ctx);
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret detail");
  });

  describe("App Check enforcement", () => {
    async function freshGuard() {
      vi.resetModules();
      return (await import("@/backend/http/guard")).withAuth("inventory.read", async () => Response.json({ ok: true }));
    }

    it("401 without a token when enforced", async () => {
      vi.stubEnv("APP_CHECK_ENFORCE", "true");
      const guarded = await freshGuard();
      expect(await status(await guarded(req("GET", { cookie: cookies.staff }), ctx))).toEqual({
        status: 401,
        code: "app-check",
      });
    });

    it("401 with an invalid token when enforced", async () => {
      vi.stubEnv("APP_CHECK_ENFORCE", "true");
      const guarded = await freshGuard();
      const res = await guarded(
        req("GET", { cookie: cookies.staff, headers: { "x-firebase-appcheck": "not-a-real-token" } }),
        ctx,
      );
      expect(res.status).toBe(401);
    });

    it("not required when enforcement is off", async () => {
      vi.stubEnv("APP_CHECK_ENFORCE", "false");
      const guarded = await freshGuard();
      expect((await guarded(req("GET", { cookie: cookies.staff }), ctx)).status).toBe(200);
    });
  });
});
