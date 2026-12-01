import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { can, type Permission } from "@/shared/permissions";
import {
  ROLE_HOME,
  SESSION_COOKIE,
  type Role,
  type SessionUser,
} from "@/shared/roles";
import { verifySession } from "@/backend/auth/session";

/**
 * Data Access Layer: the single place pages and handlers learn who the
 * current user is. Memoised per request.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  // Verification checks expiry against the clock and revocation against Auth,
  // so it must never run during (runtime) prerendering — only per request.
  await connection();
  return verifySession(cookie);
});

/** For pages: redirect to /login when there is no valid session. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** For pages: the user must hold `permission`; others are sent to their own area. */
export async function requirePermission(
  permission: Permission,
): Promise<SessionUser> {
  const user = await requireUser();
  if (!can(user.role, permission)) redirect(ROLE_HOME[user.role]);
  return user;
}

/** For pages: the user must hold `role`; others are sent to their own area. */
export async function requireRole(role: Role): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== role) redirect(ROLE_HOME[user.role]);
  return user;
}
