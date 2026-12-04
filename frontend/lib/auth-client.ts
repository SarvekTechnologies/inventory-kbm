"use client";

import { getSupabase } from "@/frontend/lib/supabase";
import { clearSyncStatus } from "@/frontend/lib/sync-status";
import { isRole, resolvePostLoginPath, toLoginEmail } from "@/shared/roles";

/** Browser-side sign-in / sign-out with Supabase Auth. */

export class LoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoginError";
  }
}

function loginMessage(error: { code?: string; status?: number; message?: string }): string {
  switch (error.code) {
    case "invalid_credentials":
    case "email_address_invalid":
    case "user_not_found":
      return "Incorrect username or password.";
    case "user_banned":
      return "This account has been disabled. Please contact the administrator.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return "Too many attempts. Please wait a few minutes and try again.";
  }
  if (error.status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (!error.status) return "Network error. Check your connection and try again.";
  return "Sign-in failed. Please try again.";
}

/**
 * Signs in, then checks the account's profile: inactive accounts are signed
 * straight out again. Returns where to go next (inside the user's own area).
 */
export async function login(email: string, password: string, next: string | null): Promise<{ redirectTo: string }> {
  const supabase = getSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ email: toLoginEmail(email), password });
  if (error || !data.user) throw new LoginError(loginMessage(error ?? {}));

  const { data: profile } = await supabase.from("profiles").select("role, active").eq("id", data.user.id).maybeSingle();
  if (!profile || !profile.active || !isRole(profile.role)) {
    await supabase.auth.signOut();
    throw new LoginError("This account is not active. Please contact the administrator.");
  }
  return { redirectTo: resolvePostLoginPath(profile.role, next) };
}

/**
 * Signs out on this device and clears local copies of business data (the
 * service worker's page cache, "last synced"), so the next person on a
 * shared device never sees the previous user's data. Callers then do a
 * full page load.
 */
export async function logout(): Promise<void> {
  await getSupabase().auth.signOut({ scope: "local" }).catch(() => undefined);
  clearSyncStatus();
  navigator.serviceWorker?.controller?.postMessage("clear-pages");
}
