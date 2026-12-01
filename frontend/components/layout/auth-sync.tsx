"use client";

import { onAuthStateChanged } from "firebase/auth";
import { useEffect } from "react";
import { logout } from "@/frontend/lib/auth-client";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { hardNavigate } from "@/frontend/lib/hard-navigate";

/**
 * Keeps the Firebase client session (used for Firestore reads under
 * Security Rules) consistent with the server session cookie. If the browser
 * has no Firebase user, or a different one, both sessions — and all local
 * data — are cleared.
 */
export function AuthSync({ uid }: { uid: string }) {
  useEffect(() => {
    const { auth } = getClientFirebase();
    return onAuthStateChanged(auth, (user) => {
      if (!user || user.uid !== uid) {
        void logout().then(() => hardNavigate("/login"));
      }
    });
  }, [uid]);

  return null;
}
