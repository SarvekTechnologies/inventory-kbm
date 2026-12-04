import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/database.types";
import { supabasePublicConfig } from "@/shared/supabase-config";

let admin: SupabaseClient<Database> | undefined;

/**
 * Service-role client: bypasses RLS. Server only, and only for work a
 * normal session can't do (creating logins, changing roles). Never pass
 * its results to the browser without checking the caller is an admin first.
 */
export function supabaseAdmin(): SupabaseClient<Database> {
  if (admin) return admin;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error("SUPABASE_SECRET_KEY is not set (server only).");
  admin = createClient<Database>(supabasePublicConfig().url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return admin;
}
