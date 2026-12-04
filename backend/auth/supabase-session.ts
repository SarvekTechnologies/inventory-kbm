import "server-only";
import type { ServerSupabase } from "@/backend/supabase/server";
import { isRole, type SessionUser } from "@/shared/roles";

/**
 * Who is signed in, from the Supabase session in the request cookies.
 * The token is verified by Supabase Auth; the role and the active flag come
 * from `profiles` (never from the token), so deactivating or demoting a user
 * takes effect on their very next request.
 */
export async function loadSessionUser(supabase: ServerSupabase): Promise<SessionUser | null> {
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, role, active")
    .eq("id", claims.sub)
    .maybeSingle();
  if (!profile || !profile.active || !isRole(profile.role)) return null;

  return {
    uid: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    displayName: profile.full_name,
    role: profile.role,
  };
}
