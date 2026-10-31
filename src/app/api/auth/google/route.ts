import { NextResponse } from "next/server";
import { generateCodeVerifier, generateState } from "arctic";
import { OAUTH_COOKIE, appUrl, cookieOptions, googleConfigured } from "@/lib/auth";
import { googleClient } from "@/lib/oauth-db";

export const dynamic = "force-dynamic";

/** Starts the Google sign-in: state + PKCE, stored in a short-lived httpOnly cookie. */
export async function GET() {
  if (!googleConfigured()) return NextResponse.redirect(new URL("/login?error=config", appUrl()));
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = googleClient().createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_COOKIE, JSON.stringify({ state, verifier }), cookieOptions(600));
  return res;
}
