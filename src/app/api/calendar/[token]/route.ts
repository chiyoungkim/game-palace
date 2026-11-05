import { eq, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { safeEqual } from "@/lib/auth";
import { ensureSettings, guestLabel, stayPlace } from "@/lib/data";
import { shiftDayKey } from "@/lib/time";
import { dueDaysWithin } from "@/lib/chores";
import { buildIcs, eventOccurrenceUid, type IcsEvent } from "@/lib/ics";
import { expandEvents } from "@/lib/occurrences";
import { attachGuests } from "@/lib/stay-guests";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const settings = await ensureSettings();
  if (!safeEqual(token, settings.icsToken)) return new Response("Not found", { status: 404 });

  const db = await getDb();
  const [stays, users, rooms, events, blocks, tasks, overrides, choreRows, choreCompletions] = await Promise.all([
    db.select().from(schema.stays).where(eq(schema.stays.status, "approved")).then((r) => attachGuests(r)),
    db.select().from(schema.users),
    db.select().from(schema.rooms).where(ne(schema.rooms.kind, "space")).then((r) => r as import("@/lib/data").Room[]),
    db.select().from(schema.events).where(eq(schema.events.status, "confirmed")),
    db.select().from(schema.hostAvailability),
    db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.status, "todo")),
    db.select().from(schema.eventOccurrenceOverrides),
    settings.includeChoresInCalendar ? db.select().from(schema.chores).where(eq(schema.chores.active, true)) : Promise.resolve([]),
    settings.includeChoresInCalendar ? db.select().from(schema.choreCompletions) : Promise.resolve([]),
  ]);
  const nowMs = Date.now();
  const occurrences = expandEvents(events, overrides, { from: new Date(nowMs - 31 * 86400_000), to: new Date(nowMs + 183 * 86400_000) }, settings.timezone);
  const userById = new Map(users.map((u) => [u.id, u]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));

  const items: IcsEvent[] = [];
  for (const s of stays) {
    const where = stayPlace(s.roomId, roomById).label;
    const extras = [
      s.bringingDog ? `Dog x${Math.max(1, s.dogCount)}` : null,
      s.pickupNeeded ? `Pickup: ${s.pickupDetails ?? "needed"}` : null,
      s.earlyCheckin ? "Early check-in" : null,
      s.lateCheckout ? "Late checkout" : null,
      s.hostNotes,
    ].filter(Boolean);
    items.push({
      uid: `stay-${s.id}`,
      summary: `🛏 ${guestLabel(s, userById)} · ${where}`,
      start: s.arriveAt,
      end: s.departAt,
      description: extras.join("\n") || undefined,
      stamp: s.updatedAt,
    });
  }
  for (const o of occurrences) {
    items.push({
      // One-off events keep their original UID; occurrences are keyed by their ORIGINAL start so moving one does not change its identity.
      uid: o.recurring ? eventOccurrenceUid(o.event.id, o.originalStart) : `event-${o.event.id}`,
      summary: `🎲 ${o.title}`,
      start: o.startAt,
      end: o.endAt,
      description: o.description ?? undefined,
    });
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
  // Chores due in the next 60 days as all-day items (admin-only feed; toggle in Settings).
  for (const c of choreRows) {
    const comps = choreCompletions.filter((x) => x.choreId === c.id);
    for (const day of dueDaysWithin(c, comps, new Date(), settings.timezone, 60)) {
      items.push({
        uid: `chore-${c.id}-${day}`,
        summary: `🧹 ${c.title}`,
        start: new Date(`${day}T00:00:00Z`),
        end: new Date(`${day}T00:00:00Z`),
        allDay: { startDay: day, endDay: shiftDayKey(day, 1) },
        description: [c.area, c.estimatedMinutes ? `About ${c.estimatedMinutes} min` : null, c.notes].filter(Boolean).join("\n") || undefined,
      });
    }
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
