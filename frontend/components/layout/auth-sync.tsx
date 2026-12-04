"use client";

import { useEffect } from "react";
import { hardNavigate } from "@/frontend/lib/hard-navigate";
import { getSupabase } from "@/frontend/lib/supabase";

/**
 * If this tab's session ends (signed out in another tab, expired) or a
 * different user signs in elsewhere, reload into the sign-in page so the
 * screen never shows one user's data under another's session.
 */
export function AuthSync({ uid }: { uid: string }) {
  useEffect(() => {
    const { data } = getSupabase().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || (session && session.user.id !== uid)) {
        hardNavigate("/login");
      }
    });
    return () => data.subscription.unsubscribe();
  }, [uid]);

  return null;
}
