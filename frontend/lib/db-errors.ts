"use client";

import { ApiClientError } from "@/frontend/lib/api-client";

/** Error shape returned by supabase-js (PostgREST, RPC, Storage). */
interface DbError {
  code?: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

const CONFLICT = new Set([
  "insufficient-stock", "stale", "already-finalized", "already-reversed", "wrong-status", "unit-locked",
  "duplicate-in-file", "no-change", "duplicate-slip", "duplicate-slip-id", "storage-unverified",
]);

/**
 * Turns a database error into the same ApiClientError the rest of the UI
 * already handles. Our SQL functions raise P0001 with a stable code in
 * `hint` and a message written for the user.
 */
export function toClientError(error: DbError, duplicateMessage = "This already exists."): ApiClientError {
  if (error.code === "P0001" && error.hint) {
    let details: unknown;
    try {
      details = error.details ? JSON.parse(error.details) : undefined;
    } catch {
      details = undefined;
    }
    const status = error.hint === "forbidden" ? 403 : error.hint === "not-found" ? 404 : CONFLICT.has(error.hint) ? 409 : 400;
    return new ApiClientError(status, error.hint, trimDecimals(error.message), details);
  }
  switch (error.code) {
    case "23505":
      return new ApiClientError(409, "duplicate", duplicateMessage);
    case "23503":
      return new ApiClientError(409, "in-use", "This is still used by other records, so it can't be removed.");
    case "23514":
    case "22P02":
      return new ApiClientError(400, "invalid", "A value is not valid. Please check and try again.");
    case "42501":
      return new ApiClientError(403, "forbidden", "You don't have permission to do this.");
  }
  if (/fetch|network/i.test(error.message)) {
    return new ApiClientError(0, "network-error", "Network error. Check your connection and try again.");
  }
  return new ApiClientError(500, "server-error", "Something went wrong. Please try again.");
}

/** "10.000 available" → "10 available", "2.500" → "2.5" (numeric columns print 3 decimals). */
export function trimDecimals(message: string): string {
  return message.replace(/\b(\d+)\.(\d*?)0+\b/g, (_m, int: string, frac: string) => (frac ? `${int}.${frac}` : int));
}

/** Throws the mapped error if a supabase-js result failed; returns its data otherwise. */
export function unwrap<T>(result: { data: T; error: DbError | null }, duplicateMessage?: string): NonNullable<T> {
  if (result.error) throw toClientError(result.error, duplicateMessage);
  // supabase-js only returns null data together with an error.
  return result.data as NonNullable<T>;
}

/** Writes are never attempted (or queued) without a connection. */
export function assertOnline(): void {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new ApiClientError(0, "offline", "You're offline. Reconnect to save changes.");
  }
}
