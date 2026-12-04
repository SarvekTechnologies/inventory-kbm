"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/database.types";
import { supabasePublicConfig } from "@/shared/supabase-config";

export type BrowserSupabase = SupabaseClient<Database>;

let client: BrowserSupabase | undefined;

/**
 * The browser's Supabase client. It uses the signed-in user's session
 * (kept in cookies, shared with the server), so every read and write is
 * checked by the database's Row Level Security policies.
 */
export function getSupabase(): BrowserSupabase {
  if (!client) {
    const { url, publishableKey } = supabasePublicConfig();
    client = createBrowserClient<Database>(url, publishableKey);
  }
  return client;
}
