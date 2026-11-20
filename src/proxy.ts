import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

// /api/integrations/tally/* authenticate by HMAC signature only (see SPEC section K). The connector routes (/api/mcp, /oauth/*, /.well-known/*) authenticate themselves (bearer tokens, or the session on the consent page).
const PUBLIC = ["/login", "/not-invited", "/api/auth/google", "/api/calendar/", "/api/cron/", "/api/google-calendar/webhook", "/api/mcp", "/oauth/register", "/oauth/token", "/oauth/authorize", "/.well-known/", "/api/integrations/tally/"];

/**
 * First gate: requires a validly signed session cookie. This does NOT decide who is an admin;
 * every page, server action and API route re-checks the user in the database (see src/lib/authz.ts).
 */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"))) return NextResponse.next();
  let session = null;
  try {
    session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  } catch {
    session = null;
  }
  if (session) {
    // lets server code (requireAdminPage) send a guest who followed an old /notifications link to their own page
    const headers = new Headers(req.headers);
    headers.set("x-gp-path", pathname);
    return NextResponse.next({ request: { headers } });
  }
  if (pathname.startsWith("/api/")) return new NextResponse("Unauthorized", { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
