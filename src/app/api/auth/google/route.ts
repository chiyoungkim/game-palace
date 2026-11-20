import { NextResponse, type NextRequest } from "next/server";
import { generateCodeVerifier, generateState } from "arctic";
import { OAUTH_COOKIE, appUrl, cookieOptions, googleConfigured, safeNext } from "@/lib/auth";
import { googleClient } from "@/lib/oauth-db";

export const dynamic = "force-dynamic";

/** Starts the Google sign-in: state + PKCE, stored in a short-lived httpOnly cookie. */
export async function GET(req: NextRequest) {
  if (!googleConfigured()) return NextResponse.redirect(new URL("/login?error=config", appUrl()));
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = googleClient().createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  const res = NextResponse.redirect(url);
  // The join code (from /login?join=…) rides in this httpOnly cookie, never in the callback URL.
  const join = req.nextUrl.searchParams.get("join")?.slice(0, 100) || undefined;
  const next = safeNext(req.nextUrl.searchParams.get("next")); // lets the Claude connector consent screen send people back after sign-in
  res.cookies.set(OAUTH_COOKIE, JSON.stringify({ state, verifier, ...(join ? { join } : {}), ...(next ? { next } : {}) }), cookieOptions(600));
  return res;
}
