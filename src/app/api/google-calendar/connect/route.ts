import { NextResponse } from "next/server";
import { generateCodeVerifier, generateState } from "arctic";
import { appUrl, cookieOptions } from "@/lib/auth";
import { getCurrentUser, getPreview } from "@/lib/authz";
import { GCAL_OAUTH_COOKIE, connectUrl } from "@/lib/gcal-connect";
import { calendarSyncConfigured } from "@/lib/gcal-sync";

export const dynamic = "force-dynamic";

/** Admins only. Starts the separate Google Calendar authorization (not the sign-in). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });
  if (await getPreview()) return new Response("Previewing: actions are disabled", { status: 403 });
  if (!calendarSyncConfigured()) return NextResponse.redirect(new URL("/settings/calendar?error=config", appUrl()));
  const state = generateState();
  const verifier = generateCodeVerifier();
  const res = NextResponse.redirect(connectUrl(state, verifier));
  res.cookies.set(GCAL_OAUTH_COOKIE, JSON.stringify({ state, verifier }), cookieOptions(600));
  return res;
}
