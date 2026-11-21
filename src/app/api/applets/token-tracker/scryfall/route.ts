import { appletUser, errorResponse, json } from "@/lib/applets/api";
import { parseLookup, scryfallProxy } from "@/lib/applets/scryfall-proxy";

export const dynamic = "force-dynamic";

/** Signed-in only, allowlisted lookups only (see scryfall-proxy.ts). Cached for 24 h in memory and via Cache-Control. */
export async function GET(req: Request) {
  try {
    await appletUser("token-tracker");
    const lookup = parseLookup(new URL(req.url).searchParams);
    if (!lookup) return json({ error: "bad_request", message: "That lookup isn't allowed." }, 400);
    const r = await scryfallProxy().lookup(lookup);
    // Card art is optional: when Scryfall is down answer 200 + unavailable so browsers don't log network errors for it.
    if (!r.ok) return json({ unavailable: true, message: r.message }, 200);
    return json({ cards: r.cards }, 200, { "Cache-Control": "private, max-age=86400" });
  } catch (e) {
    return errorResponse(e);
  }
}
