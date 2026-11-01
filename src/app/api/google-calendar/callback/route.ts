import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/auth";
import { getCurrentUser, getPreview } from "@/lib/authz";
import { withErrorReporting } from "@/lib/errors";
import { GCAL_OAUTH_COOKIE, completeCalendarConnect } from "@/lib/gcal-connect";
import { syncInBackground } from "@/lib/gcal-sync";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });
  if (await getPreview()) return new Response("Previewing: actions are disabled", { status: 403 });
  const to = (q: string) => {
    const res = NextResponse.redirect(new URL(`/settings/calendar?${q}`, appUrl()));
    res.cookies.delete(GCAL_OAUTH_COOKIE);
    return res;
  };
  let saved: { state?: string; verifier?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get(GCAL_OAUTH_COOKIE)?.value ?? "{}");
  } catch {
    saved = {};
  }
  const sp = req.nextUrl.searchParams;
  if (sp.get("error")) return to("error=denied");
  const result = await withErrorReporting("server", "GET /api/google-calendar/callback", () =>
    completeCalendarConnect({ userId: user.id, code: sp.get("code"), state: sp.get("state"), expectedState: saved.state ?? null, verifier: saved.verifier ?? null }),
  );
  if (!result.ok) return to(`error=${result.reason}`);
  syncInBackground("connected");
  return to("connected=1");
}
