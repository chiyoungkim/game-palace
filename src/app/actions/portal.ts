"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/authz";
import { ensureSettings } from "@/lib/data";
import { checkbox, idField, localDate, localDateTime, optInt, parseForm, reqStr, type ActionState } from "@/lib/forms";
import { notifyAdmins, notifyUser, CATEGORY_LABEL, type NotifyCategory } from "@/lib/notify";
import { RATE_LIMIT_MESSAGE, allowCreate } from "@/lib/ratelimit";
import { validateRequestWindow } from "@/lib/requests";
import { writeStayGuests } from "@/lib/stay-guests";
import { parseLocalInput } from "@/lib/time";
import { buildStayValues, computeHeadsUp, setRsvp, submitGameRequest, submitStayRequest, type StayRequestInput } from "@/lib/visitor-requests";

const refresh = () => revalidatePath("/", "layout");
const MAX_TEXT = 2000;
const text = z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, MAX_TEXT) : null), z.string().nullable());

/* ---------------- stay requests ---------------- */

const requestForm = z.object({
  id: idField,
  arriveAt: localDateTime("Arrival"),
  departAt: localDateTime("Departure"),
  withPartner: checkbox,
  placeMode: z.enum(["palace", "room", "elsewhere"]).default("palace"),
  preferredRoomId: idField,
  elsewhereLabel: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null), z.string().nullable()),
  elsewhereAddress: text,
  bringingDog: checkbox,
  dogCount: optInt,
  pickupNeeded: checkbox,
  pickupDetails: text,
  earlyCheckin: checkbox,
  lateCheckout: checkbox,
  dietaryNotes: text,
  plusOneNotes: text,
  event: z.string().optional(),
  visibility: z.enum(["public", "private"]).default("public"),
  guestNotes: text,
});

/** The form fields -> the plain request the domain function takes (lib/visitor-requests.ts, shared with the assistant). */
function stayInput(d: z.output<typeof requestForm>, fd: FormData): StayRequestInput {
  return {
    arriveAt: d.arriveAt, departAt: d.departAt, withPartner: d.withPartner, placeMode: d.placeMode, preferredRoomId: d.preferredRoomId, elsewhereLabel: d.elsewhereLabel, elsewhereAddress: d.elsewhereAddress,
    bringingDog: d.bringingDog, dogCount: d.dogCount, pickupNeeded: d.pickupNeeded, pickupDetails: d.pickupDetails, earlyCheckin: d.earlyCheckin, lateCheckout: d.lateCheckout, dietaryNotes: d.dietaryNotes,
    plusOneNotes: d.plusOneNotes, event: d.event, visibility: d.visibility, guestNotes: d.guestNotes,
    guestUserIds: fd.getAll("guestUserId").map((v) => Number(v)), guestNames: fd.getAll("guestName").map((v) => String(v)),
  };
}

export async function requestStay(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(requestForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const res = await submitStayRequest(user, stayInput(parsed.data, fd));
  if ("error" in res) return { error: res.error };
  refresh();
  redirect(`/my-stays/${res.id}`);
}

/** Edit your own pending request (not yet approved). */
export async function updateMyRequest(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(requestForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const stay = parsed.data.id ? (await db.select().from(schema.stays).where(eq(schema.stays.id, parsed.data.id)))[0] : undefined;
  if (!stay || stay.guestId !== user.id) return { error: "Request not found." };
  if (stay.status !== "requested") return { error: "Only pending requests can be edited. Ask for a change instead." };
  const built = await buildStayValues(user, stayInput(parsed.data, fd));
  if ("error" in built) return { error: built.error };
  await db.update(schema.stays).set(built.values as Partial<typeof schema.stays.$inferInsert>).where(eq(schema.stays.id, stay.id));
  await writeStayGuests(stay.id, built.people, user.id);
  await notifyAdmins({ kind: "request", category: "requests", title: `${user.name.split(/\s+/)[0]} updated their stay request`, href: `/requests?id=stay-${stay.id}` });
  refresh();
  redirect(`/my-stays/${stay.id}`);
}

export async function withdrawRequest(fd: FormData) {
  const user = await requireUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, parsed.data.id as number)))[0];
  if (!stay || stay.guestId !== user.id || stay.status !== "requested") return;
  await db.update(schema.stays).set({ status: "cancelled", updatedAt: new Date() }).where(eq(schema.stays.id, stay.id));
  refresh();
}

/** Live, privacy-safe heads-ups for the request form. Returns text only (no names). */
export async function headsUp(arriveAt: string, departAt: string, bringingDog: boolean): Promise<string[]> {
  await requireUser();
  return computeHeadsUp(arriveAt, departAt, bringingDog);
}

/* ---------------- change requests ---------------- */

const changeForm = z.object({
  stayId: idField.refine((v) => v != null),
  mode: z.enum(["change", "cancel"]),
  arriveAt: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null), z.string().nullable()),
  departAt: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null), z.string().nullable()),
  roomId: idField,
  note: text,
});

export async function requestChange(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(changeForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const db = await getDb();
  const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, d.stayId as number)))[0];
  if (!stay || !hasGuest(stay, user.id)) return { error: "Stay not found." };
  if (stay.status !== "approved") return { error: "Only approved stays can have change requests." };
  const pending = await db.select().from(schema.stayChangeRequests).where(and(eq(schema.stayChangeRequests.stayId, stay.id), eq(schema.stayChangeRequests.status, "pending")));
  if (pending.length > 0) return { error: "You already have a change waiting for the hosts. Withdraw it first to send a different one." };
  const settings = await ensureSettings();
  let arrive: Date | null = null;
  let depart: Date | null = null;
  let roomId: number | null = null;
  if (d.mode === "change") {
    if (d.arriveAt) {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d.arriveAt)) return { error: "Arrival is not a valid date." };
      arrive = parseLocalInput(d.arriveAt, settings.timezone);
    }
    if (d.departAt) {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d.departAt)) return { error: "Departure is not a valid date." };
      depart = parseLocalInput(d.departAt, settings.timezone);
    }
    const bad = validateRequestWindow(arrive ?? stay.arriveAt, depart ?? stay.departAt, new Date(stay.arriveAt.getTime() - 400 * 86400_000), { maxNights: settings.maxRequestNights, maxAheadDays: 100000 });
    if (bad) return { error: bad };
    if (d.roomId && settings.guestsCanChooseRoom) {
      const room = (await db.select().from(schema.rooms).where(eq(schema.rooms.id, d.roomId)))[0];
      if (!room || room.kind !== "house" || !room.active) return { error: "Choose one of the house rooms." };
      roomId = room.id;
    }
    if (!arrive && !depart && !roomId && !d.note) return { error: "Tell us what you'd like to change." };
  }
  if (!(await allowCreate(user.id, "change_request"))) return { error: RATE_LIMIT_MESSAGE };
  const [row] = await db
    .insert(schema.stayChangeRequests)
    .values({ stayId: stay.id, proposedArriveAt: arrive, proposedDepartAt: depart, proposedRoomId: roomId, proposedCancel: d.mode === "cancel", note: d.note, requestedById: user.id })
    .returning({ id: schema.stayChangeRequests.id });
  await notifyAdmins({ kind: "change", category: "requests", title: `${user.name.split(/\s+/)[0]} asked to ${d.mode === "cancel" ? "cancel" : "change"} a stay`, href: `/requests?id=change-${row.id}`, dedupeKey: `request:change:${row.id}` });
  refresh();
  return { ok: true, message: "Sent. The hosts will review it." };
}

export async function withdrawChange(fd: FormData) {
  const user = await requireUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const ch = (await db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.id, parsed.data.id as number)))[0];
  if (!ch || ch.status !== "pending") return;
  const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, ch.stayId)))[0];
  if (!stay || !hasGuest(stay, user.id)) return;
  await db.delete(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.id, ch.id));
  refresh();
}

/* ---------------- comments ---------------- */

import { SUBJECTS, canAccessThread } from "@/lib/threads";

export async function addComment(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(z.object({ subjectType: z.enum(SUBJECTS), subjectId: idField.refine((v) => v != null), body: reqStr("Message").pipe(z.string().max(1000, "Keep messages under 1000 characters")) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const { subjectType, subjectId, body } = parsed.data;
  const access = await canAccessThread(user, subjectType, subjectId as number);
  if (!access.ok) return { error: "Not found." };
  if (!(await allowCreate(user.id, "comment"))) return { error: RATE_LIMIT_MESSAGE };
  const db = await getDb();
  const [row] = await db.insert(schema.requestComments).values({ subjectType, subjectId: subjectId as number, authorId: user.id, body }).returning({ id: schema.requestComments.id });
  const first = user.name.split(/\s+/)[0];
  if (user.role === "admin") {
    for (const gid of access.guestIds) {
      if (gid !== user.id) await notifyUser(gid, { kind: "comment", category: "comments", title: `${first} sent you a message`, body, href: access.href, dedupeKey: `comment:${row.id}` });
    }
  } else {
    await notifyAdmins({ kind: "comment", category: "comments", title: `${first} sent a message`, body, href: "/requests", dedupeKey: `comment:${row.id}` }, { exceptUserId: user.id });
  }
  refresh();
  return { ok: true, message: "Sent." };
}

/* ---------------- events ---------------- */

export async function rsvpEvent(fd: FormData) {
  const user = await requireUser();
  const parsed = parseForm(z.object({ eventId: idField.refine((v) => v != null), occurrenceStart: z.string().datetime(), rsvp: z.enum(["yes", "maybe", "no", "clear"]) }), fd);
  if (!parsed.ok) return;
  await setRsvp(user.id, parsed.data.eventId as number, new Date(parsed.data.occurrenceStart), parsed.data.rsvp);
  refresh();
}

const proposeForm = z.object({
  title: reqStr("Title").pipe(z.string().max(120)),
  kind: z.enum(["game_night", "dnd", "party", "activity", "other"]).default("game_night"),
  startAt: localDateTime("Start"),
  endAt: localDateTime("End"),
  expectedHeadcount: optInt,
  description: text,
});

export async function proposeEvent(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(proposeForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const { timezone } = await ensureSettings();
  const startAt = parseLocalInput(d.startAt, timezone);
  const endAt = parseLocalInput(d.endAt, timezone);
  if (endAt <= startAt) return { error: "End must be after start." };
  if (startAt.getTime() < Date.now() - 3600_000) return { error: "That's in the past." };
  if (!(await allowCreate(user.id, "event_proposal"))) return { error: RATE_LIMIT_MESSAGE };
  const db = await getDb();
  const [row] = await db
    .insert(schema.events)
    .values({ title: d.title, kind: d.kind, startAt, endAt, expectedHeadcount: d.expectedHeadcount, description: d.description, visibility: "public", status: "proposed", proposedById: user.id })
    .returning({ id: schema.events.id });
  await notifyAdmins({ kind: "event", category: "requests", title: `${user.name.split(/\s+/)[0]} proposed an event: ${d.title}`, href: `/requests?id=event-${row.id}`, dedupeKey: `request:event:${row.id}` });
  refresh();
  return { ok: true, message: "Proposed! The hosts will let you know." };
}

/* ---------------- games ---------------- */

const gameForm = z.object({
  gameId: idField.refine((v) => v != null),
  kind: z.enum(["suggest", "reserve"]),
  forDate: localDate,
  stayId: idField,
  note: text,
});

export async function requestGame(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(gameForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const res = await submitGameRequest(user, { gameId: d.gameId as number, kind: d.kind, forDate: d.forDate, stayId: d.stayId, note: d.note, expansionIds: fd.getAll("expansionIds").map(Number) });
  if ("error" in res) return { error: res.error };
  refresh();
  return { ok: true, message: res.message };
}

export async function cancelGameRequest(fd: FormData) {
  const user = await requireUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const req = (await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, parsed.data.id as number)))[0];
  if (!req || req.requestedById !== user.id || (req.status !== "pending" && req.status !== "approved")) return;
  await db.update(schema.gameRequests).set({ status: "cancelled" }).where(eq(schema.gameRequests.id, req.id));
  refresh();
}

/* ---------------- profile ---------------- */

const profileForm = z.object({
  name: reqStr("Name").pipe(z.string().max(80)),
  phone: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : null), z.string().nullable()),
  hasDog: checkbox,
  dogNotes: text,
  petAllergy: checkbox,
  dietaryNotes: text,
  preferredRoomId: idField,
  calendarIncludePublicEvents: checkbox,
});

export async function saveProfile(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(profileForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const db = await getDb();
  if (d.preferredRoomId) {
    const room = (await db.select().from(schema.rooms).where(eq(schema.rooms.id, d.preferredRoomId)))[0];
    if (!room || room.kind !== "house") return { error: "Choose one of the house rooms." };
  }
  const current = (await db.select({ p: schema.users.notifyPrefs }).from(schema.users).where(eq(schema.users.id, user.id)))[0]?.p ?? {};
  const prefs: Record<string, boolean> = { ...current };
  // Only categories the form actually showed are changed (admin-only ones are hidden from visitors).
  for (const c of Object.keys(CATEGORY_LABEL) as NotifyCategory[]) if (fd.has(`shown_${c}`)) prefs[c] = fd.get(`notify_${c}`) === "on";
  await db.update(schema.users).set({ ...d, notifyPrefs: prefs }).where(eq(schema.users.id, user.id));
  refresh();
  return { ok: true, message: "Profile saved." };
}

export async function regenerateCalendarToken() {
  const user = await requireUser();
  const { newToken } = await import("@/lib/data");
  const db = await getDb();
  await db.update(schema.users).set({ calendarToken: newToken() }).where(eq(schema.users.id, user.id));
  refresh();
}

/** Deletes everything this person saved in one tool (Profile > My tool data). Only ever their own rows. */
export async function deleteMyAppletData(fd: FormData) {
  const user = await requireUser();
  const id = String(fd.get("appletId") ?? "");
  const { getApplet } = await import("@/lib/applets/registry");
  const { deleteAll } = await import("@/lib/applets/data");
  if (!getApplet(id)) return;
  await deleteAll(user.id, id);
  revalidatePath("/profile");
}

/* ---------------- notifications ---------------- */

export async function markNotificationRead(fd: FormData) {
  const user = await requireUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.update(schema.notifications).set({ readAt: new Date() }).where(and(eq(schema.notifications.id, parsed.data.id as number), eq(schema.notifications.userId, user.id)));
  refresh();
}

export async function markAllNotificationsRead() {
  const user = await requireUser();
  const db = await getDb();
  const unread = await db.select({ id: schema.notifications.id, readAt: schema.notifications.readAt }).from(schema.notifications).where(eq(schema.notifications.userId, user.id));
  const ids = unread.filter((n) => !n.readAt).map((n) => n.id);
  if (ids.length) await db.update(schema.notifications).set({ readAt: new Date() }).where(inArray(schema.notifications.id, ids));
  refresh();
}

/* ---------------- polls ---------------- */

import { canViewPoll, canVote } from "@/lib/polls";
import { hasGuest } from "@/lib/stay-guests";

async function pollContext(user: { id: number; role: "admin" | "visitor" }, pollId: number) {
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, pollId)))[0];
  if (!poll) return null;
  const invitees = (await db.select().from(schema.pollInvitees).where(eq(schema.pollInvitees.pollId, pollId))).map((i) => i.userId);
  if (!canViewPoll(user, poll, invitees)) return null;
  return { poll, invitees };
}

export async function voteOnPoll(fd: FormData) {
  const user = await requireUser();
  const parsed = parseForm(z.object({ pollId: idField.refine((v) => v != null), optionId: idField.refine((v) => v != null), answer: z.enum(["yes", "if_need_be", "no", "clear"]) }), fd);
  if (!parsed.ok) return;
  const ctx = await pollContext(user, parsed.data.pollId as number);
  if (!ctx || !canVote(user, ctx.poll, ctx.invitees, new Date())) return;
  const db = await getDb();
  const option = (await db.select().from(schema.pollOptions).where(eq(schema.pollOptions.id, parsed.data.optionId as number)))[0];
  if (!option || option.pollId !== ctx.poll.id) return;
  const { answer } = parsed.data;
  await db.delete(schema.pollVotes).where(and(eq(schema.pollVotes.optionId, option.id), eq(schema.pollVotes.userId, user.id)));
  if (answer !== "clear") await db.insert(schema.pollVotes).values({ pollId: ctx.poll.id, optionId: option.id, userId: user.id, answer });
  refresh();
}

const proposePollForm = z.object({
  title: reqStr("Title").pipe(z.string().max(120)),
  description: text,
  kind: z.enum(["dates", "options"]),
  eventKind: z.enum(["game_night", "dnd", "party", "activity", "other"]).default("game_night"),
  labels: text,
});

/** A visitor suggests a poll. It sits in the admin requests inbox until approved; only then does it open for voting. */
export async function proposePoll(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(proposePollForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const { timezone } = await ensureSettings();
  const opts: { startAt: Date | null; endAt: Date | null; label: string | null }[] = [];
  if (d.kind === "dates") {
    const starts = fd.getAll("slotStart").map(String);
    const ends = fd.getAll("slotEnd").map(String);
    for (let i = 0; i < starts.length; i++) {
      if (!starts[i]) continue;
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(starts[i]) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ends[i] ?? "")) return { error: "Each date needs a start and an end." };
      const startAt = parseLocalInput(starts[i], timezone);
      const endAt = parseLocalInput(ends[i], timezone);
      if (endAt <= startAt) return { error: "A date ends before it starts." };
      if (startAt.getTime() < Date.now() - 3600_000) return { error: "One of those dates is in the past." };
      opts.push({ startAt, endAt, label: null });
    }
    opts.sort((a, b) => a.startAt!.getTime() - b.startAt!.getTime());
  } else {
    for (const line of (d.labels ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) opts.push({ startAt: null, endAt: null, label: line.slice(0, 120) });
  }
  if (opts.length < 2) return { error: "Add at least two options to vote on." };
  if (opts.length > 12) return { error: "Please keep it to 12 options or fewer." };
  if (!(await allowCreate(user.id, "poll_proposal"))) return { error: RATE_LIMIT_MESSAGE };
  const db = await getDb();
  const [poll] = await db.insert(schema.polls).values({ title: d.title, description: d.description?.slice(0, 1000) ?? null, kind: d.kind, eventKind: d.eventKind, createdById: user.id, audience: "everyone_signed_in", status: "proposed" }).returning();
  await db.insert(schema.pollOptions).values(opts.map((o, i) => ({ pollId: poll.id, ...o, sortOrder: i })));
  await notifyAdmins({ kind: "poll", category: "requests", title: `${user.name.split(/\s+/)[0]} suggested a poll: ${d.title}`, href: `/requests?id=poll-${poll.id}`, dedupeKey: `request:poll:${poll.id}` });
  refresh();
  return { ok: true, message: "Sent! The hosts will open it for voting." };
}

export async function addPollComment(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const user = await requireUser();
  const parsed = parseForm(z.object({ pollId: idField.refine((v) => v != null), body: reqStr("Message").pipe(z.string().max(1000, "Keep messages under 1000 characters")) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const ctx = await pollContext(user, parsed.data.pollId as number);
  if (!ctx || ctx.poll.status === "proposed" || ctx.poll.status === "cancelled") return { error: "Not found." };
  if (!(await allowCreate(user.id, "comment"))) return { error: RATE_LIMIT_MESSAGE };
  const db = await getDb();
  const [row] = await db.insert(schema.requestComments).values({ subjectType: "poll", subjectId: ctx.poll.id, authorId: user.id, body: parsed.data.body }).returning({ id: schema.requestComments.id });
  const first = user.name.split(/\s+/)[0];
  if (user.role === "admin") {
    if (ctx.poll.createdById && ctx.poll.createdById !== user.id) await notifyUser(ctx.poll.createdById, { kind: "comment", category: "comments", title: `${first} commented on ${ctx.poll.title}`, body: parsed.data.body, href: `/welcome/polls/${ctx.poll.id}`, dedupeKey: `comment:${row.id}` });
  } else {
    await notifyAdmins({ kind: "comment", category: "comments", title: `${first} commented on poll: ${ctx.poll.title}`, body: parsed.data.body, href: `/polls/${ctx.poll.id}`, dedupeKey: `comment:${row.id}` }, { exceptUserId: user.id });
  }
  refresh();
  return { ok: true, message: "Sent." };
}
