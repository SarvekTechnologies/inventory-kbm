"use client";

/**
 * Full page load. Used only after sign-out: the Firestore instance has been
 * terminated and its offline cache wiped, so the app must boot fresh — a
 * client-side router navigation would keep the dead instance in memory.
 */
export function hardNavigate(path: string) {
  window.location.assign(path);
}
