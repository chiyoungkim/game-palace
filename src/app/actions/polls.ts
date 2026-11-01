"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ensureSettings } from "@/lib/data";
import { idField, localDateTime, optStr, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { notifyUser } from "@/lib/notify";
import { cancelPollCore, closePoll, notifyPollOpened, schedulePollOption } from "@/lib/polls-run";
import { parseLocalInput } from "@/lib/time";

const refresh = () => revalidatePath("/", "layout");

const POLL_KINDS = ["game_night", "dnd", "party", "activity", "other"] as const;

const pollForm = z.object({
  title: reqStr("Title").pipe(z.string().max(120)),
  description: optStr,
  kind: z.enum(["dates", "options"]),
  eventKind: z.enum(POLL_KINDS).default("game_night"),
  locationNote: optStr,
  audience: z.enum(["everyone_signed_in", "selected"]).default("everyone_signed_in"),
  deadline: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Invalid deadline").nullable()),
  labels: optStr,
});
void localDateTime;

export async function createPoll(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parseForm(pollForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const { timezone } = await ensureSettings();
  const deadline = d.deadline ? parseLocalInput(d.deadline, timezone) : null;
  if (deadline && deadline.getTime() < Date.now()) return { error: "The deadline is in the past." };
  type Opt = { startAt: Date | null; endAt: Date | null; label: string | null };
  const opts: Opt[] = [];
  if (d.kind === "dates") {
    const starts = fd.getAll("slotStart").map(String);
    const ends = fd.getAll("slotEnd").map(String);
    for (let i = 0; i < starts.length; i++) {
      if (!starts[i]) continue;
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(starts[i]) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ends[i] ?? "")) return { error: "Each date needs a start and an end." };
      const startAt = parseLocalInput(starts[i], timezone);
      const endAt = parseLocalInput(ends[i], timezone);
      if (endAt <= startAt) return { error: "A date ends before it starts." };
      opts.push({ startAt, endAt, label: null });
    }
    const seen = new Set(opts.map((o) => o.startAt!.getTime()));
    if (seen.size !== opts.length) return { error: "Two of the dates are the same." };
    opts.sort((a, b) => a.startAt!.getTime() - b.startAt!.getTime());
  } else {
    for (const line of (d.labels ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) opts.push({ startAt: null, endAt: null, label: line.slice(0, 120) });
  }
  if (opts.length < 2) return { error: "Add at least two options to vote on." };
  if (opts.length > 20) return { error: "Please keep it to 20 options or fewer." };
  const invitees = [...new Set(fd.getAll("invitee").map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (d.audience === "selected" && invitees.length === 0) return { error: "Choose who can vote, or open it to everyone." };
  const db = await getDb();
  const [poll] = await db.insert(schema.polls).values({ title: d.title, description: d.description?.slice(0, 2000) ?? null, kind: d.kind, eventKind: d.eventKind, locationNote: d.locationNote?.slice(0, 200) ?? null, createdById: admin.id, audience: d.audience, deadline, status: "open" }).returning();
  await db.insert(schema.pollOptions).values(opts.map((o, i) => ({ pollId: poll.id, ...o, sortOrder: i })));
  if (d.audience === "selected") {
    const valid = (await db.select({ id: schema.users.id }).from(schema.users)).map((u) => u.id);
    await db.insert(schema.pollInvitees).values(invitees.filter((id) => valid.includes(id)).map((userId) => ({ pollId: poll.id, userId })));
  }
  await notifyPollOpened(poll, admin.id);
  refresh();
  redirect(`/polls/${poll.id}`);
}

export async function decidePollProposal(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), decision: z.enum(["approved", "declined"]) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, parsed.data.id as number)))[0];
  if (!poll || poll.status !== "proposed") return { error: "That proposal is no longer pending." };
  if (parsed.data.decision === "approved") {
    const [open] = await db.update(schema.polls).set({ status: "open" }).where(eq(schema.polls.id, poll.id)).returning();
    if (poll.createdById) await notifyUser(poll.createdById, { kind: "poll", category: "decisions", title: `Your poll is open: ${poll.title}`, href: `/welcome/polls/${poll.id}`, dedupeKey: `poll-approved:${poll.id}` });
    await notifyPollOpened(open, admin.id);
  } else {
    await db.update(schema.polls).set({ status: "cancelled" }).where(eq(schema.polls.id, poll.id));
    if (poll.createdById) await notifyUser(poll.createdById, { kind: "poll", category: "decisions", title: `Your poll idea wasn't opened: ${poll.title}`, href: "/welcome/polls", dedupeKey: `poll-declined:${poll.id}` });
  }
  refresh();
  return { ok: true, message: parsed.data.decision === "approved" ? "Poll opened." : "Declined." };
}

export async function closePollAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), winnerOptionId: idField, resultText: optStr }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, parsed.data.id as number)))[0];
  if (!poll) return { error: "Poll not found." };
  let text = parsed.data.resultText?.slice(0, 300) ?? null;
  if (!text && parsed.data.winnerOptionId) {
    const o = (await db.select().from(schema.pollOptions).where(eq(schema.pollOptions.id, parsed.data.winnerOptionId)))[0];
    if (o && o.pollId === poll.id && o.label) text = `Winner: ${o.label}`;
  }
  if (poll.status === "open") await closePoll(poll.id, { resultText: text });
  else if (poll.status === "closed") await db.update(schema.polls).set({ resultText: text }).where(eq(schema.polls.id, poll.id));
  else return { error: "This poll is already finished." };
  refresh();
  return { ok: true, message: "Poll closed." };
}

export async function schedulePollAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), optionId: idField.refine((v) => v != null, "Pick the winning date") }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const r = await schedulePollOption(parsed.data.id as number, parsed.data.optionId as number, admin.id);
  if (!r.ok) return { error: r.error };
  const { syncCleaning } = await import("@/lib/sync");
  await syncCleaning();
  const { calendarTouched } = await import("@/lib/gcal-sync");
  await calendarTouched("polls");
  refresh();
  return { ok: true, message: "Scheduled. Everyone who voted has been told." };
}

export async function cancelPollAction(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  await cancelPollCore(parsed.data.id as number);
  refresh();
}
