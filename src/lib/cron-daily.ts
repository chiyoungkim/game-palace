import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { loadChores } from "./chores-data";
import { ensureSettings } from "./data";
import { notifyAdmins, notifyUser } from "./notify";
import { dayKey, shiftDayKey } from "./time";

/**
 * Once-a-day job (Vercel Cron, Hobby plan): arrival reminders for tomorrow and the admin digest.
 * Idempotent: every notification has a dedupeKey, so re-running the same day sends nothing twice.
 */
export async function runDaily(now: Date = new Date()): Promise<{ reminders: number; digests: number }> {
  const db = await getDb();
  const settings = await ensureSettings();
  const tz = settings.timezone;
  const today = dayKey(now, tz);
  const tomorrow = shiftDayKey(today, 1);
  const stays = await db.select().from(schema.stays).where(eq(schema.stays.status, "approved"));
  const users = await db.select().from(schema.users);
  const nameOf = (id: number) => users.find((u) => u.id === id)?.name.split(/\s+/)[0] ?? "Someone";

  let reminders = 0;
  for (const s of stays.filter((x) => dayKey(x.arriveAt, tz) === tomorrow)) {
    for (const uid of [s.guestId, s.partnerGuestId]) {
      if (!uid) continue;
      const ok = await notifyUser(uid, {
        kind: "reminder",
        category: "reminders",
        title: "See you tomorrow!",
        body: "Your stay at the Game Palace starts tomorrow. Door code, Wi-Fi and house rules are in the house guide.",
        href: "/guide",
        dedupeKey: `reminder:stay:${s.id}`,
      });
      if (ok) reminders++;
    }
  }

  const [pStays, pChanges, pGames, pEvents] = await Promise.all([
    db.select().from(schema.stays).where(eq(schema.stays.status, "requested")),
    db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.status, "pending")),
    db.select().from(schema.gameRequests).where(eq(schema.gameRequests.status, "pending")),
    db.select().from(schema.events).where(eq(schema.events.status, "proposed")),
  ]);
  const pending = pStays.length + pChanges.length + pGames.length + pEvents.length;
  const arrivals = stays.filter((s) => dayKey(s.arriveAt, tz) === today);
  const departures = stays.filter((s) => dayKey(s.departAt, tz) === today);
  const chores = await loadChores(now);
  const choresDue = chores.items.filter((i) => i.kind === "chore" && i.dueDay <= today).length;
  let digests = 0;
  if (pending + arrivals.length + departures.length + choresDue > 0) {
    const lines = [
      pending ? `${pending} request${pending === 1 ? "" : "s"} waiting` : null,
      arrivals.length ? `Arriving today: ${arrivals.map((s) => nameOf(s.guestId)).join(", ")}` : null,
      departures.length ? `Leaving today: ${departures.map((s) => nameOf(s.guestId)).join(", ")}` : null,
      choresDue ? `${choresDue} chore${choresDue === 1 ? "" : "s"} due` : null,
    ].filter(Boolean) as string[];
    digests = await notifyAdmins({ kind: "digest", category: "digest", title: "Your Game Palace day", body: lines.join("\n"), href: pending ? "/requests" : "/", dedupeKey: `digest:${today}` });
  }
  return { reminders, digests };
}
