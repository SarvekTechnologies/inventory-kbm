import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/shared/roles";

/**
 * Optimistic check only: if there is no session cookie at all, skip the
 * server render and go straight to /login. Real verification (signature,
 * revocation, role, active account) happens in the Data Access Layer.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.next();
  }

  const { pathname, search } = request.nextUrl;
  const loginUrl = new URL("/login", request.url);
  if (pathname !== "/") {
    loginUrl.searchParams.set("next", `${pathname}${search}`);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/", "/admin/:path*", "/staff/:path*"],
};
