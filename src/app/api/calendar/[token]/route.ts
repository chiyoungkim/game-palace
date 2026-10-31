import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { safeEqual } from "@/lib/auth";
import { ensureSettings, guestLabel } from "@/lib/data";
import { buildIcs, type IcsEvent } from "@/lib/ics";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const settings = await ensureSettings();
  if (!safeEqual(token, settings.icsToken)) return new Response("Not found", { status: 404 });

  const db = await getDb();
  const [stays, users, rooms, events, blocks, tasks] = await Promise.all([
    db.select().from(schema.stays).where(eq(schema.stays.status, "approved")),
    db.select().from(schema.users),
    db.select().from(schema.rooms),
    db.select().from(schema.events).where(eq(schema.events.status, "confirmed")),
    db.select().from(schema.hostAvailability),
    db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.status, "todo")),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));

  const items: IcsEvent[] = [];
  for (const s of stays) {
    const room = s.roomId ? roomById.get(s.roomId)?.name : null;
    const extras = [
      s.bringingDog ? `Dog x${Math.max(1, s.dogCount)}` : null,
      s.pickupNeeded ? `Pickup: ${s.pickupDetails ?? "needed"}` : null,
      s.earlyCheckin ? "Early check-in" : null,
      s.lateCheckout ? "Late checkout" : null,
      s.hostNotes,
    ].filter(Boolean);
    items.push({
      uid: `stay-${s.id}`,
      summary: `🛏 ${guestLabel(s, userById)} — ${room ?? "No room yet"}`,
      start: s.arriveAt,
      end: s.departAt,
      description: extras.join("\n") || undefined,
      stamp: s.updatedAt,
    });
  }
  for (const e of events) {
    items.push({ uid: `event-${e.id}`, summary: `🎲 ${e.title}`, start: e.startAt, end: e.endAt, description: e.description ?? undefined });
  }
  for (const b of blocks) {
    items.push({
      uid: `block-${b.id}`,
      summary: b.kind === "away" ? "✈️ Hosts away" : "🚫 Not hosting",
      start: b.startAt,
      end: b.endAt,
      description: b.note ?? undefined,
    });
  }
  for (const t of tasks) {
    items.push({
      uid: `task-${t.id}`,
      summary: `🧹 ${t.urgent ? "URGENT: " : ""}${t.title}`,
      start: t.dueAt,
      end: new Date(t.dueAt.getTime() + 30 * 60_000),
      description: t.checklist.length ? t.checklist.map((c) => `- ${c}`).join("\n") : undefined,
    });
  }

  const body = buildIcs(items, { name: settings.houseName, timezone: settings.timezone });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="game-palace.ics"',
      "Cache-Control": "no-store",
    },
  });
}
