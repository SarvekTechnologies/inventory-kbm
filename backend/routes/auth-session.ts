import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  ApiError,
  assertAppCheck,
  assertSafeMutation,
  parseJson,
  toErrorResponse,
} from "@/backend/http/guard";
import { resolvePostLoginPath, SESSION_COOKIE } from "@/shared/roles";
import { AuthError, createSession } from "@/backend/auth/session";

const loginBody = z.object({
  idToken: z.string().min(1).max(8192),
  next: z.string().max(2048).optional(),
});

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

/** Exchange a fresh Firebase ID token for an httpOnly session cookie. */
export async function POST(request: NextRequest) {
  try {
    assertSafeMutation(request);
    await assertAppCheck(request);
    const body = await parseJson(request, loginBody).catch(() => {
      throw new ApiError(400, "bad-request", "Invalid sign-in request.");
    });

    const { cookie, maxAgeSeconds, user } = await createSession(
      body.idToken,
    ).catch((error: unknown) => {
      if (error instanceof AuthError)
        throw new ApiError(error.status, error.code, error.message);
      throw error;
    });

    const response = NextResponse.json({
      user: { displayName: user.displayName, role: user.role },
      redirectTo: resolvePostLoginPath(user.role, body.next),
    });
    response.cookies.set(SESSION_COOKIE, cookie, cookieOptions(maxAgeSeconds));
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** Sign out: clear the session cookie. Works even when the session is already invalid. */
export async function DELETE(request: NextRequest) {
  try {
    assertSafeMutation(request);
  } catch (error) {
    return toErrorResponse(error);
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", cookieOptions(0));
  return response;
}
