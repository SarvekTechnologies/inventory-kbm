import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { loadSessionUser } from "@/backend/auth/supabase-session";
import { createSupabaseServerClient } from "@/backend/supabase/server";
import { can, type Permission } from "@/shared/permissions";
import { ROLE_HOME, type Role, type SessionUser } from "@/shared/roles";

/**
 * Data Access Layer: the single place pages and handlers learn who the
 * current user is. Memoised per request.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  // Session checks depend on the request and the clock: never prerender them.
  await connection();
  return loadSessionUser(await createSupabaseServerClient());
});

/** For pages: redirect to /login when there is no valid session. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** For pages: the user must hold `permission`; others are sent to their own area. */
export async function requirePermission(permission: Permission): Promise<SessionUser> {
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
