import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabasePublicConfig } from "@/shared/supabase-config";

/**
 * Runs before every app page:
 *  1. Refreshes the Supabase session cookies when the access token is about
 *     to expire (Server Components can't write cookies themselves).
 *  2. Optimistic redirect: no valid session → /login. Role and active-account
 *     checks still happen in the Data Access Layer and in the database.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { url, publishableKey } = supabasePublicConfig();

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  if (data?.claims?.sub) return response;

  const { pathname, search } = request.nextUrl;
  const loginUrl = new URL("/login", request.url);
  if (pathname !== "/") loginUrl.searchParams.set("next", `${pathname}${search}`);
  const redirect = NextResponse.redirect(loginUrl);
  // Keep any cookie changes (e.g. a cleared, expired session).
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

export const config = {
  matcher: ["/", "/admin/:path*", "/staff/:path*"],
};
