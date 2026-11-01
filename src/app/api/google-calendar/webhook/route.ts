import { checkWebhook, syncInBackground } from "@/lib/gcal-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Google push notification. Public (Google cannot sign in), so it trusts only a matching channel id + secret token,
 * does nothing with the body, and only triggers a sync.
 */
export async function POST(req: Request) {
  const verdict = await checkWebhook({
    channelId: req.headers.get("x-goog-channel-id"),
    token: req.headers.get("x-goog-channel-token"),
    state: req.headers.get("x-goog-resource-state"),
  });
  if (verdict === "bad") return new Response("Unauthorized", { status: 401 });
  if (verdict === "sync") syncInBackground("webhook");
  return new Response(null, { status: 200 });
}
