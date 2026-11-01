import { safeEqual } from "@/lib/auth";
import { runDaily } from "@/lib/cron-daily";
import { withErrorReporting } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`. Without a matching secret nothing runs. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !given || !safeEqual(given, secret)) return new Response("Unauthorized", { status: 401 });
  return Response.json({ ok: true, ...(await withErrorReporting("cron", "GET /api/cron/daily", () => runDaily())) });
}
