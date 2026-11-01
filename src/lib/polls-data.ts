import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ensureSettings } from "./data";
import { ANSWER_LABEL, bestOptionId, canViewPoll, canVote, firstName, scoreOptions, type Answer, type OptionResult, type PollViewer } from "./polls";

type Poll = typeof schema.polls.$inferSelect;
export type Viewer = PollViewer & { name?: string };

export interface PollListItem {
  id: number;
  title: string;
  kind: "dates" | "options";
  status: string;
  deadline: Date | null;
  optionCount: number;
  voterCount: number;
  iVoted: boolean;
  mine: boolean;
  audience: string;
}

async function inviteesOf(pollId: number): Promise<number[]> {
  const db = await getDb();
  return (await db.select().from(schema.pollInvitees).where(eq(schema.pollInvitees.pollId, pollId))).map((i) => i.userId);
}

/** Polls the viewer is allowed to see (admins: all). Filtering happens here, in the loader. */
export async function loadPollList(viewer: Viewer): Promise<PollListItem[]> {
  const db = await getDb();
  const [polls, options, votes, invitees] = await Promise.all([
    db.select().from(schema.polls),
    db.select({ id: schema.pollOptions.id, pollId: schema.pollOptions.pollId }).from(schema.pollOptions),
    db.select().from(schema.pollVotes),
    db.select().from(schema.pollInvitees),
  ]);
  return polls
    .filter((p) => canViewPoll(viewer, p, invitees.filter((i) => i.pollId === p.id).map((i) => i.userId)))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((p) => {
      const v = votes.filter((x) => x.pollId === p.id);
      return {
        id: p.id,
        title: p.title,
        kind: p.kind,
        status: p.status,
        deadline: p.deadline,
        optionCount: options.filter((o) => o.pollId === p.id).length,
        voterCount: new Set(v.map((x) => x.userId)).size,
        iVoted: v.some((x) => x.userId === viewer.id),
        mine: p.createdById === viewer.id,
        audience: p.audience,
      };
    });
}

export interface PollOptionView {
  id: number;
  label: string | null;
  startAt: Date | null;
  endAt: Date | null;
  result: OptionResult;
  best: boolean;
  myAnswer: Answer | null;
  /** first names for visitors, full names for admins */
  yes: string[];
  ifNeedBe: string[];
  no: string[];
}

export interface PollView {
  id: number;
  title: string;
  description: string | null;
  kind: "dates" | "options";
  eventKind: string;
  locationNote: string | null;
  status: string;
  audience: string;
  deadline: Date | null;
  resultText: string | null;
  resultEventId: number | null;
  createdBy: string | null;
  mine: boolean;
  canVote: boolean;
  tz: string;
  options: PollOptionView[];
  invitees: { id: number; name: string }[]; // admins only
  voters: number;
  nonVoters: string[]; // admins only (names)
  thread: { id: number; author: string; mine: boolean; fromHost: boolean; body: string; createdAt: Date }[];
}

/** One poll for one viewer, or null (-> 404) when they may not see it. Visitors only ever receive first names. */
export async function loadPoll(viewer: Viewer, pollId: number, now: Date = new Date()): Promise<PollView | null> {
  const db = await getDb();
  const poll = (await db.select().from(schema.polls).where(eq(schema.polls.id, pollId)))[0];
  if (!poll) return null;
  const inviteeIds = await inviteesOf(poll.id);
  if (!canViewPoll(viewer, poll, inviteeIds)) return null;
  const [options, votes, users, comments] = await Promise.all([
    db.select().from(schema.pollOptions).where(eq(schema.pollOptions.pollId, poll.id)).orderBy(asc(schema.pollOptions.sortOrder), asc(schema.pollOptions.id)),
    db.select().from(schema.pollVotes).where(eq(schema.pollVotes.pollId, poll.id)),
    db.select({ id: schema.users.id, name: schema.users.name, role: schema.users.role }).from(schema.users),
    db.select().from(schema.requestComments).where(eq(schema.requestComments.subjectType, "poll")).orderBy(asc(schema.requestComments.createdAt), asc(schema.requestComments.id)),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const label = (id: number) => {
    const u = byId.get(id);
    if (!u) return "Someone";
    return viewer.role === "admin" ? u.name : firstName(u.name);
  };
  const results = scoreOptions(options.map((o) => o.id), votes.map((v) => ({ optionId: v.optionId, answer: v.answer })));
  const best = poll.status === "proposed" ? null : bestOptionId(results);
  const voterSet = new Set(votes.map((v) => v.userId));
  const audienceIds = poll.audience === "selected" ? inviteeIds : users.map((u) => u.id);
  return {
    id: poll.id,
    title: poll.title,
    description: poll.description,
    kind: poll.kind,
    eventKind: poll.eventKind,
    locationNote: poll.locationNote,
    status: poll.status,
    audience: poll.audience,
    deadline: poll.deadline,
    resultText: poll.resultText,
    resultEventId: poll.resultEventId,
    createdBy: poll.createdById ? label(poll.createdById) : null,
    mine: poll.createdById === viewer.id,
    canVote: canVote(viewer, poll, inviteeIds, now),
    tz: (await ensureSettings()).timezone,
    options: options.map((o, i) => {
      const ov = votes.filter((v) => v.optionId === o.id);
      const names = (a: Answer) => ov.filter((v) => v.answer === a).map((v) => label(v.userId));
      return {
        id: o.id,
        label: o.label,
        startAt: o.startAt,
        endAt: o.endAt,
        result: results[i],
        best: best === o.id,
        myAnswer: ov.find((v) => v.userId === viewer.id)?.answer ?? null,
        yes: names("yes"),
        ifNeedBe: names("if_need_be"),
        no: names("no"),
      };
    }),
    invitees: viewer.role === "admin" ? inviteeIds.map((id) => ({ id, name: label(id) })) : [],
    voters: voterSet.size,
    nonVoters: viewer.role === "admin" ? audienceIds.filter((id) => !voterSet.has(id) && byId.get(id)?.role !== undefined).map(label) : [],
    thread: comments
      .filter((c) => c.subjectId === poll.id)
      .map((c) => ({ id: c.id, author: label(c.authorId), mine: c.authorId === viewer.id, fromHost: byId.get(c.authorId)?.role === "admin", body: c.body, createdAt: c.createdAt })),
  };
}

/** Open polls for the visitor home card / admin dashboard. */
export async function loadOpenPolls(viewer: Viewer, now: Date = new Date()): Promise<PollListItem[]> {
  return (await loadPollList(viewer)).filter((p) => p.status === "open" && (!p.deadline || p.deadline > now));
}

export async function loadProposedPolls() {
  const db = await getDb();
  const polls = await db.select().from(schema.polls).where(eq(schema.polls.status, "proposed"));
  const [options, users] = await Promise.all([db.select().from(schema.pollOptions), db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)]);
  return polls.map((p) => ({ ...p, options: options.filter((o) => o.pollId === p.id).sort((a, b) => a.sortOrder - b.sortOrder), proposer: users.find((u) => u.id === p.createdById)?.name ?? "Someone" }));
}

export async function proposedPollCount(): Promise<number> {
  const db = await getDb();
  return (await db.select({ id: schema.polls.id }).from(schema.polls).where(eq(schema.polls.status, "proposed"))).length;
}

export { ANSWER_LABEL };
export type { Poll };
