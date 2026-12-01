import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { writeAuditLog } from "@/backend/audit/log";
import { getServerEnv } from "@/backend/env";
import { adminAuth, adminDb } from "@/backend/firebase/admin";
import { isRole, type Role, type SessionUser } from "@/shared/roles";

/** A session may only be minted from a sign-in that happened this recently. */
export const RECENT_SIGN_IN_SECONDS = 5 * 60;

export type AuthErrorCode =
  | "invalid-token"
  | "stale-login"
  | "no-role"
  | "inactive";

export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export function isRecentSignIn(
  authTimeSeconds: number,
  nowMs = Date.now(),
): boolean {
  const age = nowMs / 1000 - authTimeSeconds;
  return age >= -60 && age <= RECENT_SIGN_IN_SECONDS; // allow small clock skew
}

interface UserProfile {
  displayName: string;
  role: Role;
}

/** Reads users/{uid} and returns the profile only if it is active and matches the claimed role. */
async function loadActiveProfile(
  uid: string,
  claimedRole: Role,
): Promise<UserProfile | null> {
  const snap = await adminDb().collection("users").doc(uid).get();
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  if (data.active !== true || data.role !== claimedRole) return null;
  return {
    displayName:
      typeof data.displayName === "string" && data.displayName
        ? data.displayName
        : "User",
    role: claimedRole,
  };
}

export interface CreatedSession {
  cookie: string;
  maxAgeSeconds: number;
  user: SessionUser;
}

/**
 * Exchanges a fresh Firebase ID token for a session cookie.
 * Never trusts anything from the client except the signed ID token itself.
 */
export async function createSession(idToken: string): Promise<CreatedSession> {
  const auth = adminAuth();

  let decoded;
  try {
    decoded = await auth.verifyIdToken(idToken, true);
  } catch {
    throw new AuthError(
      "invalid-token",
      401,
      "Your sign-in could not be verified. Please try again.",
    );
  }

  if (!isRecentSignIn(decoded.auth_time)) {
    throw new AuthError(
      "stale-login",
      401,
      "Your sign-in has expired. Please sign in again.",
    );
  }

  const role = decoded.role;
  if (!isRole(role)) {
    throw new AuthError(
      "no-role",
      403,
      "This account has not been given access yet. Please contact the administrator.",
    );
  }

  const profile = await loadActiveProfile(decoded.uid, role);
  if (!profile) {
    throw new AuthError(
      "inactive",
      403,
      "This account is deactivated or not set up. Please contact the administrator.",
    );
  }

  const maxAgeSeconds = getServerEnv().SESSION_MAX_AGE_DAYS * 24 * 60 * 60;
  const cookie = await auth.createSessionCookie(idToken, {
    expiresIn: maxAgeSeconds * 1000,
  });

  await adminDb()
    .collection("users")
    .doc(decoded.uid)
    .update({ lastLoginAt: FieldValue.serverTimestamp() });

  await writeAuditLog({
    action: "auth.login",
    actorId: decoded.uid,
    actorName: profile.displayName,
    targetType: "user",
    targetId: decoded.uid,
    meta: { role },
  });

  return {
    cookie,
    maxAgeSeconds,
    user: {
      uid: decoded.uid,
      email: decoded.email ?? null,
      displayName: profile.displayName,
      role,
    },
  };
}

/**
 * Verifies a session cookie: signature, expiry, revocation, disabled account,
 * role claim and active profile. Returns null for anything invalid.
 */
export async function verifySession(
  cookie: string | undefined,
): Promise<SessionUser | null> {
  if (!cookie) return null;

  let decoded;
  try {
    decoded = await adminAuth().verifySessionCookie(cookie, true);
  } catch {
    return null;
  }

  const role = decoded.role;
  if (!isRole(role)) return null;

  const profile = await loadActiveProfile(decoded.uid, role);
  if (!profile) return null;

  return {
    uid: decoded.uid,
    email: decoded.email ?? null,
    displayName: profile.displayName,
    role,
  };
}
