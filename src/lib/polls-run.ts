import { and, eq, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ensureSettings } from "./data";
import { fmtRange } from "./format";
import { notifyUser } from "./notify";
import { fmt } from "./time";

/** Server-side poll logic with NO authorization of its own: callers (admin actions, cron) are responsible for that. */

type Poll = typeof schema.polls.$inferSelect;

export async function audienceUserIds(poll: Poll): Promise<number[]> {
  const db = await getDb();
  if (poll.audience === "selected") return (await db.select().from(schema.pollInvitees).where(eq(schema.pollInvitees.pollId, poll.id))).map((i) => i.userId);
  return (await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.disabled, false), isNotNull(schema.users.email)))).map((u) => u.id);
}

export async function voterIds(pollId: number): Promise<number[]> {
  const db = await getDb();
  return [...new Set((await db.select().from(schema.pollVotes).where(eq(schema.pollVotes.pollId, pollId))).map((v) => v.userId))];
}

const hrefFor = async (userId: number) => {
  const db = await getDb();
  const u = (await db.select({ role: schema.users.role }).from(schema.users).where(eq(schema.users.id, userId)))[0];
  return u?.role === "admin" ? "/polls" : "/welcome/polls";
};
const pollHref = async (userId: number, pollId: number) => `${await hrefFor(userId)}/${pollId}`;

/** Tell the audience a poll is open. Idempotent per (user, poll). */
export async function notifyPollOpened(poll: Poll, exceptUserId?: number): Promise<number> {
  let n = 0;
  for (const uid of await audienceUserIds(poll)) {
    if (uid === exceptUserId) continue;
    if (await notifyUser(uid, { kind: "poll", category: "polls", title: `Vote: ${poll.title}`, body: poll.deadline ? "Please vote before the deadline." : "Tell us which works for you.", href: await pollHref(uid, poll.id), dedupeKey: `poll-open:${poll.id}` })) n++;
  }
  return n;
}

export async function closePoll(pollId: number, opts: { auto?: boolean; resultText?: string | null } = {}): Promise<boolean> {
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, pollId)))[0];
  if (!poll || poll.status !== "open") return false;
  await db.update(schema.polls).set({ status: "closed", resultText: opts.resultText ?? poll.resultText }).where(eq(schema.polls.id, pollId));
  const targets = new Set([...(await voterIds(pollId)), ...(poll.createdById ? [poll.createdById] : [])]);
  for (const uid of targets) {
    await notifyUser(uid, { kind: "poll", category: "polls", title: `Poll closed: ${poll.title}`, body: opts.resultText ?? (opts.auto ? "The deadline passed, so voting is closed. The hosts will pick a result." : "Voting is closed."), href: await pollHref(uid, poll.id), dedupeKey: `poll-closed:${poll.id}` });
  }
  return true;
}

/** Pick the winning date option: creates a one-off public event, RSVPs voters, links the poll, tells every voter. */
export async function schedulePollOption(pollId: number, optionId: number, actorId: number): Promise<{ ok: true; eventId: number } | { ok: false; error: string }> {
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, pollId)))[0];
  if (!poll) return { ok: false, error: "Poll not found." };
  if (poll.kind !== "dates") return { ok: false, error: "Only date polls can be scheduled as an event." };
  if (poll.status !== "open" && poll.status !== "closed") return { ok: false, error: "This poll is already finished." };
  const option = (await db.select().from(schema.pollOptions).where(and(eq(schema.pollOptions.id, optionId), eq(schema.pollOptions.pollId, pollId))))[0];
  if (!option?.startAt || !option.endAt) return { ok: false, error: "Choose one of this poll's dates." };
  const description = [poll.description, poll.locationNote ? `Where: ${poll.locationNote}` : null].filter(Boolean).join("\n\n") || null;
  const [ev] = await db.insert(schema.events).values({ title: poll.title, kind: poll.eventKind, startAt: option.startAt, endAt: option.endAt, description, visibility: "public", status: "confirmed", proposedById: poll.createdById }).returning();
  const votes = await db.select().from(schema.pollVotes).where(and(eq(schema.pollVotes.pollId, pollId), eq(schema.pollVotes.optionId, optionId)));
  for (const v of votes) {
    if (v.answer === "no") continue;
    await db.insert(schema.eventRsvps).values({ eventId: ev.id, userId: v.userId, occurrenceStart: option.startAt, rsvp: v.answer === "yes" ? "yes" : "maybe" }).onConflictDoNothing();
  }
  await db.update(schema.polls).set({ status: "scheduled", resultEventId: ev.id, resultText: null }).where(eq(schema.polls.id, pollId));
  const tz = (await ensureSettings()).timezone;
  const when = fmtRange(option.startAt, option.endAt, tz);
  const everyone = new Set([...(await voterIds(pollId)), ...(poll.createdById ? [poll.createdById] : [])]);
  for (const uid of everyone) {
    if (uid === actorId) continue;
    const mine = votes.find((v) => v.userId === uid);
    const body = mine?.answer === "yes" ? `${when}. You're marked as going.` : mine?.answer === "if_need_be" ? `${when}. You're marked as maybe.` : when;
    await notifyUser(uid, { kind: "poll", category: "polls", title: `Scheduled: ${poll.title}`, body, href: (await hrefFor(uid)) === "/polls" ? `/events/${ev.id}` : "/welcome/events", dedupeKey: `poll-scheduled:${poll.id}` });
  }
  return { ok: true, eventId: ev.id };
}

export async function cancelPollCore(pollId: number): Promise<boolean> {
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, pollId)))[0];
  if (!poll || poll.status === "scheduled" || poll.status === "cancelled") return false;
  await db.update(schema.polls).set({ status: "cancelled" }).where(eq(schema.polls.id, pollId));
  if (poll.status === "open") {
    for (const uid of await voterIds(pollId)) await notifyUser(uid, { kind: "poll", category: "polls", title: `Poll cancelled: ${poll.title}`, href: await pollHref(uid, poll.id), dedupeKey: `poll-cancelled:${poll.id}` });
  }
  return true;
}

/**
 * Daily job (idempotent): auto-close polls whose deadline passed (no scheduling) and remind non-voters
 * about polls closing within 24 hours.
 */
export async function runPollsDaily(now: Date = new Date()): Promise<{ closed: number; reminders: number }> {
  const db = await getDb();
  const open = await db.select().from(schema.polls).where(eq(schema.polls.status, "open"));
  let closed = 0;
  let reminders = 0;
  for (const p of open) {
    if (!p.deadline) continue;
    if (p.deadline.getTime() <= now.getTime()) {
      if (await closePoll(p.id, { auto: true })) closed++;
      continue;
    }
    if (p.deadline.getTime() - now.getTime() <= 24 * 3600_000) {
      const voted = new Set(await voterIds(p.id));
      const tz = (await ensureSettings()).timezone;
      for (const uid of await audienceUserIds(p)) {
        if (voted.has(uid) || uid === p.createdById) continue;
        if (await notifyUser(uid, { kind: "poll", category: "polls", title: `Last call: ${p.title}`, body: `Voting closes ${fmt(p.deadline, tz, "EEE MMM d, h:mm a")}.`, href: await pollHref(uid, p.id), dedupeKey: `poll-reminder:${p.id}` })) reminders++;
      }
    }
  }
  return { closed, reminders };
}


