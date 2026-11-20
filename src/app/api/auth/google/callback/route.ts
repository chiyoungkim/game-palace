import { NextResponse, type NextRequest } from "next/server";
import { OAUTH_COOKIE, SESSION_COOKIE, appUrl, cookieOptions, safeNext, signSession } from "@/lib/auth";
import { completeSignIn } from "@/lib/oauth";
import { realSignInDeps } from "@/lib/oauth-db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const base = appUrl();
  const to = (path: string) => NextResponse.redirect(new URL(path, base));
  let saved: { state?: string; verifier?: string; join?: string; next?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get(OAUTH_COOKIE)?.value ?? "{}");
  } catch {
    saved = {};
  }
  const sp = req.nextUrl.searchParams;
  if (sp.get("error")) {
    const res = to("/login?error=denied");
    res.cookies.delete(OAUTH_COOKIE);
    return res;
  }
  const result = await completeSignIn(
    { code: sp.get("code"), state: sp.get("state"), expectedState: saved.state ?? null, codeVerifier: saved.verifier ?? null, joinCode: typeof saved.join === "string" ? saved.join : null },
    realSignInDeps(),
  );
  let res: NextResponse;
  if (result.ok) {
    res = to(result.signedUp ? "/welcome?joined=1" : (safeNext(saved.next) ?? (result.user.role === "admin" ? "/" : "/welcome")));
    res.cookies.set(SESSION_COOKIE, await signSession(result.user.id), cookieOptions());
  } else if (result.reason === "not_invited") res = to("/not-invited");
  else if (result.reason === "disabled") res = to("/not-invited?reason=disabled");
  else if (result.reason === "signup_limit") res = to("/login?error=signup_limit");
  else if (result.reason === "unverified") res = to("/login?error=unverified");
  else res = to("/login?error=state");
  res.cookies.delete(OAUTH_COOKIE);
  return res;
}
