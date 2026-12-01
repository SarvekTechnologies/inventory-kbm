import "server-only";
import { connection, type NextRequest } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, type SessionUser } from "@/shared/roles";
import { verifySession } from "@/backend/auth/session";
import { getServerEnv } from "@/backend/env";
import { adminAppCheck } from "@/backend/firebase/admin";
import { can, type Permission } from "@/shared/permissions";
import { isJsonRequest, isSameOrigin, jsonError } from "@/backend/http/request";

export const APP_CHECK_HEADER = "x-firebase-appcheck";

/** Throw from handlers to return a typed JSON error. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Structured, client-safe detail (e.g. the list of short stock lines). */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return jsonError(error.status, error.code, error.message, error.details);
  }
  console.error("[api] unhandled error", error);
  return jsonError(
    500,
    "server-error",
    "Something went wrong on the server. Please try again.",
  );
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const WITH_BODY = new Set(["POST", "PUT", "PATCH"]);

/** CSRF + content-type checks for cookie-authenticated mutations. */
export function assertSafeMutation(request: NextRequest): void {
  if (!MUTATING.has(request.method)) return;
  if (!isSameOrigin(request)) {
    throw new ApiError(403, "forbidden", "Request rejected.");
  }
  if (WITH_BODY.has(request.method) && !isJsonRequest(request)) {
    throw new ApiError(
      415,
      "unsupported-media-type",
      "Requests must be sent as JSON.",
    );
  }
}

/** Verifies the App Check token when APP_CHECK_ENFORCE=true. */
export async function assertAppCheck(request: NextRequest): Promise<void> {
  if (!getServerEnv().APP_CHECK_ENFORCE) return;
  const token = request.headers.get(APP_CHECK_HEADER);
  const failure = new ApiError(
    401,
    "app-check",
    "App verification failed. Reload the page and try again.",
  );
  if (!token) throw failure;
  try {
    await adminAppCheck().verifyToken(token);
  } catch {
    throw failure;
  }
}

/** Parse and validate a JSON body; 400 with field messages on failure. */
export async function parseJson<T extends z.ZodType>(
  request: NextRequest,
  schema: T,
): Promise<z.infer<T>> {
  const raw: unknown = await request.json().catch(() => {
    throw new ApiError(400, "bad-request", "Request body must be valid JSON.");
  });
  const result = schema.safeParse(raw);
  if (!result.success) {
    const detail = result.error.issues
      .slice(0, 5)
      .map((i) =>
        i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message,
      )
      .join("; ");
    throw new ApiError(400, "validation-error", detail || "Invalid request.");
  }
  return result.data;
}

export interface AuthedContext<P> {
  user: SessionUser;
  params: Promise<P>;
}

type RouteContext<P> = { params: Promise<P> };

/**
 * Wraps a Route Handler with: CSRF checks for mutations, App Check,
 * session verification (signature, revocation, disabled, role, active
 * profile) and a permission check. `permission: null` = any signed-in user.
 */
export function withAuth<P = Record<string, string>>(
  permission: Permission | null,
  handler: (request: NextRequest, ctx: AuthedContext<P>) => Promise<Response>,
) {
  return async (
    request: NextRequest,
    routeContext: RouteContext<P>,
  ): Promise<Response> => {
    // Authenticated responses are per-request: never prerender them at build time.
    await connection();
    try {
      assertSafeMutation(request);
      await assertAppCheck(request);

      const user = await verifySession(
        request.cookies.get(SESSION_COOKIE)?.value,
      );
      if (!user) {
        throw new ApiError(
          401,
          "unauthenticated",
          "Your session has expired. Please sign in again.",
        );
      }
      if (permission && !can(user.role, permission)) {
        throw new ApiError(
          403,
          "forbidden",
          "You don't have permission to do this.",
        );
      }

      return await handler(request, { user, params: routeContext.params });
    } catch (error) {
      return toErrorResponse(error);
    }
  };
}
