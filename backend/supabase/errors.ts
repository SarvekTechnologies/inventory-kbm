import "server-only";
import { ApiError } from "@/backend/http/guard";

/** Error from supabase-js (PostgREST / RPC). */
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
 * Turns a database error into a client-safe ApiError. Our SQL functions
 * raise `P0001` with a stable code in `hint`, a user-facing message, and
 * optional JSON in `detail` (see `public._fail`).
 */
export function fromDbError(error: DbError): ApiError {
  if (error.code === "P0001" && error.hint) {
    let details: unknown;
    if (error.details) {
      try {
        details = JSON.parse(error.details);
      } catch {
        details = undefined;
      }
    }
    const status = error.hint === "forbidden" ? 403 : error.hint === "not-found" ? 404 : CONFLICT.has(error.hint) ? 409 : 400;
    return new ApiError(status, error.hint, error.message, details);
  }
  if (error.code === "23505") return new ApiError(409, "duplicate", "This already exists.");
  if (error.code === "23503") return new ApiError(409, "in-use", "This is still used by other records, so it can't be removed.");
  if (error.code === "23514" || error.code === "22P02") return new ApiError(400, "invalid", "A value is not valid.");
  if (error.code === "42501" || error.code === "PGRST301") return new ApiError(403, "forbidden", "You don't have permission to do this.");
  console.error("[db] unexpected error", error);
  return new ApiError(500, "server-error", "Something went wrong on the server. Please try again.");
}
