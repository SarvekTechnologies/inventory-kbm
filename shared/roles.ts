/**
 * Role & session constants shared by server code, the proxy and client code.
 * Contains no secrets and no server-only imports.
 */

export const ROLES = ["admin", "staff"] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return (
    typeof value === "string" && (ROLES as readonly string[]).includes(value)
  );
}

/** httpOnly cookie holding the Firebase session cookie. `__session` is the
 *  only cookie name Firebase Hosting / App Hosting forwards to the server. */
export const SESSION_COOKIE = "__session";

export const ROLE_HOME: Record<Role, string> = {
  admin: "/admin",
  staff: "/staff",
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrator",
  staff: "Staff",
};

export interface SessionUser {
  uid: string;
  email: string | null;
  displayName: string;
  role: Role;
}

/**
 * Where to send a user after login. Honours `next` only when it is a
 * same-site path inside the user's own area (prevents open redirects and
 * staff landing on admin URLs).
 */
export function resolvePostLoginPath(role: Role, next?: string | null): string {
  const home = ROLE_HOME[role];
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.includes("\\")
  ) {
    return home;
  }
  const pathOnly = next.split(/[?#]/)[0] ?? "";
  return pathOnly === home || pathOnly.startsWith(`${home}/`) ? next : home;
}
