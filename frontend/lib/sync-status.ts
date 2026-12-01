"use client";

import { useSyncExternalStore } from "react";

/**
 * "Last synced" bookkeeping for offline mode: when a Firestore read comes
 * from the SERVER (not the local cache), we record the time. The offline
 * banner shows it so cached data is never mistaken for live stock.
 */
const KEY = "kbm:last-synced";
const EVENT = "kbm:synced";

export function markSynced(fromCache: boolean) {
  if (fromCache || typeof window === "undefined") return;
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(EVENT));
}

function read(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useLastSynced(): number | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

export function clearSyncStatus() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
