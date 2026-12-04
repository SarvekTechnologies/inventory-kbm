import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { Database } from "@/shared/database.types";
import { supabasePublicConfig } from "@/shared/supabase-config";

export type ServerSupabase = SupabaseClient<Database>;

/**
 * Supabase client for Server Components, Route Handlers and Server Actions,
 * acting as the signed-in user (their cookies), so RLS applies.
 * Create one per request.
 */
export async function createSupabaseServerClient(): Promise<ServerSupabase> {
  const store = await cookies();
  const { url, publishableKey } = supabasePublicConfig();
  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Server Components can't set cookies; the proxy refreshes the session instead.
        }
      },
    },
  });
}
