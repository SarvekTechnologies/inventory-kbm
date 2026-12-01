import { FirebaseError } from "firebase/app";
import { signInWithEmailAndPassword, signOut } from "firebase/auth";
import { apiFetch, ApiClientError } from "@/frontend/lib/api-client";
import { clearIndexedDbPersistence, terminate } from "firebase/firestore";
import { getClientFirebase } from "@/frontend/lib/firebase";
import { clearSyncStatus } from "@/frontend/lib/sync-status";

/** Browser-side auth helpers. The server session cookie is the authority. */

export class LoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoginError";
  }
}

function firebaseLoginMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    switch (error.code) {
      case "auth/invalid-credential":
      case "auth/invalid-email":
      case "auth/user-not-found":
      case "auth/wrong-password":
        return "Incorrect email or password.";
      case "auth/user-disabled":
        return "This account has been disabled. Please contact the administrator.";
      case "auth/too-many-requests":
        return "Too many attempts. Please wait a few minutes and try again.";
      case "auth/network-request-failed":
        return "Network error. Check your connection and try again.";
    }
  }
  return "Sign-in failed. Please try again.";
}

/** Sign in with Firebase, then exchange the ID token for a server session. */
export async function login(
  email: string,
  password: string,
  next: string | null,
): Promise<{ redirectTo: string }> {
  const { auth } = getClientFirebase();

  let idToken: string;
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    idToken = await credential.user.getIdToken();
  } catch (error) {
    throw new LoginError(firebaseLoginMessage(error));
  }

  try {
    return await apiFetch<{ redirectTo: string }>("/api/auth/session", {
      body: { idToken, next: next ?? undefined },
    });
  } catch (error) {
    // Keep client and server state consistent: no server session → no client session.
    await signOut(auth);
    throw new LoginError(
      error instanceof ApiClientError
        ? error.message
        : "Sign-in failed. Please try again.",
    );
  }
}

/**
 * Sign out everywhere on this device: server session cookie, Firebase
 * client session, and every local copy of business data (Firestore's
 * offline cache, the service worker's page cache, "last synced") — so the
 * next person on a shared device never sees the previous user's data.
 * Callers must then do a FULL page load (the Firestore instance is gone).
 */
export async function logout(): Promise<void> {
  // Offline the cookie can't be cleared (it is httpOnly); everything local still is.
  await apiFetch("/api/auth/session", { method: "DELETE" }).catch(
    () => undefined,
  );
  const { auth, db } = getClientFirebase();
  await signOut(auth).catch(() => undefined);
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    /* another tab may still hold the cache; it is cleared on its next sign-out */
  }
  clearSyncStatus();
  navigator.serviceWorker?.controller?.postMessage("clear-pages");
}
