import { getDb, schema } from "@/db";
import { loadHouse } from "@/lib/data";
import { buildIcs, type IcsEvent } from "@/lib/ics";
import { buildPersonalFeed } from "@/lib/personal-feed";

export const dynamic = "force-dynamic";

/** Per-user calendar feed. The token IS the credential (like the host feed), so it is only ever matched exactly. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!/^[a-f0-9]{32,64}$/.test(token)) return new Response("Not found", { status: 404 });
  const house = await loadHouse();
  const user = house.users.find((u) => u.calendarToken === token && !u.disabled);
  if (!user) return new Response("Not found", { status: 404 });
  const db = await getDb();
  const rsvps = await db.select().from(schema.eventRsvps);
  const items: IcsEvent[] = buildPersonalFeed(user, house, rsvps, new Date());
  return new Response(buildIcs(items, { name: `${house.settings.houseName}: ${user.name.split(/\s+/)[0]}`, timezone: house.settings.timezone }), { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" } });
}
