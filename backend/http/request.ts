import "server-only";
import { NextResponse, type NextRequest } from "next/server";

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export function jsonError(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json<ApiErrorBody>(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    { status },
  );
}

/**
 * CSRF defence for cookie-authenticated mutations: the browser always sends
 * `Origin` on POST/PUT/PATCH/DELETE; it must match the host serving the app.
 */
export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Mutations must send JSON (blocks simple cross-site form posts). */
export function isJsonRequest(request: NextRequest): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}
