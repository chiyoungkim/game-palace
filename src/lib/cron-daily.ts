import { weeklyDigestLine } from "./gpp-data";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { loadChores } from "./chores-data";
import { ensureSettings } from "./data";
import { dailyBackupJob } from "./backup";
import { dailyBggJob } from "./bgg-refresh";
import { dailyCalendarJob } from "./gcal-sync";
import { errorsLast24h, runJob } from "./errors";
import { notifyAdmins, notifyUser } from "./notify";
import { attachGuests, guestNamesOf, guestUserIds, joinNames } from "./stay-guests";
import { runPollsDaily } from "./polls-run";
import { dayKey, shiftDayKey } from "./time";

/**
 * Once-a-day job (Vercel Cron, Hobby plan): arrival reminders for tomorrow and the admin digest.
 * Idempotent: every notification has a dedupeKey, so re-running the same day sends nothing twice.
 */
export interface DailyResult {
  reminders: number;
  digests: number;
  jobs: { name: string; ok: boolean; error?: string }[];
}

/** Each job below is isolated through runJob: a failure is reported (error alerts) and the others still run. */
export async function runDaily(now: Date = new Date()): Promise<DailyResult> {
  const jobs: DailyResult["jobs"] = [];
  const track = async <T,>(name: string, fn: () => Promise<T>, source: "cron" | "backup" | "sync" = "cron"): Promise<T | undefined> => {
    const r = await runJob(name, fn, source);
    // a job may report its own failure (already alerted) by returning { ok: false, error }
    const self = r.ok && r.value && typeof r.value === "object" && (r.value as { ok?: unknown }).ok === false ? (r.value as { error?: string }) : null;
    jobs.push({ name, ok: r.ok && !self, error: r.error ?? self?.error });
    return r.value;
  };
  const reminders = (await track("reminders", () => sendReminders(now))) ?? 0;
  const digests = (await track("digest", () => sendDigest(now))) ?? 0;
  await track("backup", () => dailyBackupJob(now), "backup");
  await track("polls", () => runPollsDaily(now));
  await track("calendar", () => dailyCalendarJob(now), "sync");
  await track("bgg", () => dailyBggJob(now), "sync");
  for (const extra of DAILY_JOBS) await track(extra.name, () => extra.run(now));
  return { reminders, digests, jobs };
}

/** Additional daily jobs register here (backups, polls, calendar sync). */
export const DAILY_JOBS: { name: string; run: (now: Date) => Promise<unknown> }[] = [];

async function sendReminders(now: Date): Promise<number> {
  const db = await getDb();
  const settings = await ensureSettings();
  const tz = settings.timezone;
  const today = dayKey(now, tz);
  const tomorrow = shiftDayKey(today, 1);
  const stays = await db.select().from(schema.stays).where(eq(schema.stays.status, "approved")).then((r) => attachGuests(r));
  void today;
  let reminders = 0;
  for (const s of stays.filter((x) => dayKey(x.arriveAt, tz) === tomorrow)) {
    for (const uid of guestUserIds(s)) {
      const ok = await notifyUser(uid, {
        kind: "reminder",
        category: "reminders",
        title: "See you tomorrow!",
        body: "Your stay at the Game Palace starts tomorrow. Door code, Wi-Fi and house rules are in the house guide.",
        href: "/guide",
        dedupeKey: `reminder:stay:${s.id}`, // one per (user, stay): every guest with an account gets one
      });
      if (ok) reminders++;
    }
  }
  return reminders;
}

async function sendDigest(now: Date): Promise<number> {
  const db = await getDb();
  const settings = await ensureSettings();
  const tz = settings.timezone;
  const today = dayKey(now, tz);
  const stays = await db.select().from(schema.stays).where(eq(schema.stays.status, "approved")).then((r) => attachGuests(r));
  const users = await db.select().from(schema.users);
  const [pStays, pChanges, pGames, pEvents, pPolls] = await Promise.all([
    db.select().from(schema.stays).where(eq(schema.stays.status, "requested")),
    db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.status, "pending")),
    db.select().from(schema.gameRequests).where(eq(schema.gameRequests.status, "pending")),
    db.select().from(schema.events).where(eq(schema.events.status, "proposed")),
    db.select().from(schema.polls).where(eq(schema.polls.status, "proposed")),
  ]);
  const pending = pStays.length + pChanges.length + pGames.length + pEvents.length + pPolls.length;
  const arrivals = stays.filter((s) => dayKey(s.arriveAt, tz) === today);
  const departures = stays.filter((s) => dayKey(s.departAt, tz) === today);
  const chores = await loadChores(now);
  const choresDue = chores.items.filter((i) => i.kind === "chore" && i.dueDay <= today).length;
  const errors = await errorsLast24h(now);
  // GPP: a one-line scoreboard on Mondays (the last 7 days)
  const gppLine = new Date(`${today}T12:00:00Z`).getUTCDay() === 1 ? await weeklyDigestLine(now) : "";
  let digests = 0;
  if (pending + arrivals.length + departures.length + choresDue + errors + (gppLine ? 1 : 0) > 0) {
    const lines = [
      pending ? `${pending} request${pending === 1 ? "" : "s"} waiting` : null,
      arrivals.length ? `Arriving today: ${arrivals.map((s) => joinNames(guestNamesOf(s, new Map(users.map((u) => [u.id, u])), { firstOnly: true }))).join("; ")}` : null,
      departures.length ? `Leaving today: ${departures.map((s) => joinNames(guestNamesOf(s, new Map(users.map((u) => [u.id, u])), { firstOnly: true }))).join("; ")}` : null,
      choresDue ? `${choresDue} chore${choresDue === 1 ? "" : "s"} due` : null,
      gppLine || null,
      errors ? `${errors} error${errors === 1 ? "" : "s"} in the last 24h (see Settings > Errors)` : null,
    ].filter(Boolean) as string[];
    digests = await notifyAdmins({ kind: "digest", category: "digest", title: "Your Game Palace day", body: lines.join("\n"), href: pending ? "/requests" : "/", dedupeKey: `digest:${today}` });
  }
  return digests;
}
