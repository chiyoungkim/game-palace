import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { bestOptionId, canViewPoll, canVote, scoreOptions, weeklySlots } from "@/lib/polls";

let currentUid: number | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const DAY = 86400_000;
const TZ = "America/New_York";

describe("scoring", () => {
  const v = (optionId: number, answer: "yes" | "if_need_be" | "no") => ({ optionId, answer });
  it("yes = 2, if need be = 1, no = 0", () => {
    const r = scoreOptions([1, 2], [v(1, "yes"), v(1, "if_need_be"), v(1, "no"), v(2, "yes")]);
    expect(r[0]).toMatchObject({ yes: 1, ifNeedBe: 1, no: 1, score: 3 });
    expect(r[1].score).toBe(2);
    expect(bestOptionId(r)).toBe(1);
  });
  it("ties go to fewer no's, then the earlier option", () => {
    // option 1: 2 yes + 1 no = 4; option 2: 2 yes = 4 -> option 2 has fewer no's
    expect(bestOptionId(scoreOptions([1, 2], [v(1, "yes"), v(1, "yes"), v(1, "no"), v(2, "yes"), v(2, "yes")]))).toBe(2);
    expect(bestOptionId(scoreOptions([1, 2], [v(1, "yes"), v(2, "yes")]))).toBe(1);
  });
  it("nobody voting (or only no's) has no best option", () => {
    expect(bestOptionId(scoreOptions([1, 2], []))).toBeNull();
    expect(bestOptionId(scoreOptions([1], [v(1, "no")]))).toBeNull();
  });
});

describe("permissions (pure)", () => {
  const visitor = { id: 5, role: "visitor" as const };
  const admin = { id: 1, role: "admin" as const };
  it("selected polls are invisible to non-invitees; proposals only to their author and admins", () => {
    const sel = { status: "open", audience: "selected" as const, createdById: 1 };
    expect(canViewPoll(visitor, sel, [])).toBe(false);
    expect(canViewPoll(visitor, sel, [5])).toBe(true);
    expect(canViewPoll(admin, sel, [])).toBe(true);
    const prop = { status: "proposed", audience: "everyone_signed_in" as const, createdById: 5 };
    expect(canViewPoll(visitor, prop, [])).toBe(true);
    expect(canViewPoll({ id: 6, role: "visitor" }, prop, [])).toBe(false);
    expect(canViewPoll({ id: 6, role: "visitor" }, { ...prop, status: "cancelled" }, [])).toBe(false);
  });
  it("voting needs an open poll before its deadline and membership of the audience", () => {
    const now = new Date("2026-11-01T12:00:00Z");
    const open = { status: "open", audience: "everyone_signed_in" as const, createdById: 1, deadline: null };
    expect(canVote(visitor, open, [], now)).toBe(true);
    expect(canVote(visitor, { ...open, status: "closed" }, [], now)).toBe(false);
    expect(canVote(visitor, { ...open, deadline: new Date("2026-11-01T11:00:00Z") }, [], now)).toBe(false);
    expect(canVote(visitor, { ...open, audience: "selected" }, [], now)).toBe(false);
    expect(canVote(visitor, { ...open, audience: "selected" }, [5], now)).toBe(true);
  });
});

describe("quick slots helper", () => {
  it("adds the next several Saturdays at 7pm", () => {
    const s = weeklySlots("2026-11-02", 6, "19:00", 3, 3, TZ); // Mon Nov 2 -> Sat Nov 7
    expect(s.map((x) => x.start)).toEqual(["2026-11-07T19:00", "2026-11-14T19:00", "2026-11-21T19:00"]);
    expect(s[0].end).toBe("2026-11-07T22:00");
    expect(weeklySlots("2026-11-07", 6, "19:00", 1, 2, TZ)[0].start).toBe("2026-11-07T19:00"); // same day counts
  });
});

describe("polls (real DB)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const sent: { to: string; subject: string; text: string }[] = [];
  const asUser = (n: string | null) => { currentUid = n ? ids[n] : null; };
  const viewer = (n: string) => ({ id: ids[n], role: (n === "Ada" ? "admin" : "visitor") as "admin" | "visitor" });
  const local = (days: number, hh: number) => {
    const d = new Date(Date.now() + days * DAY);
    const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, "0"), dd = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${dd}T${String(hh).padStart(2, "0")}:00`;
  };
  const createdId = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { const m = String((e as Error).message).match(/NEXT_REDIRECT:\/polls\/(\d+)/); if (m) return Number(m[1]); throw e; }
    throw new Error("expected redirect");
  };
  const notesFor = async (uid: number, kind = "poll") => (await db.select().from(schema.notifications)).filter((n) => n.userId === uid && n.kind === kind);
  const SECRET = "SENTINEL-SECRET-POLL-TITLE-77";

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
      { name: "Pia Partner", email: "pia@example.com", role: "visitor" },
      { name: "Zed Zero", email: "zed@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async (m) => { sent.push(m); });
  });

  let openId = 0;
  let selectedId = 0;

  it("only admins create polls; visitors are refused", async () => {
    const a = await import("@/app/actions/polls");
    asUser("Vic");
    await expect(a.createPoll(null, fd({ title: "x", kind: "options", labels: "a\nb" }))).rejects.toThrow("Forbidden");
    await expect(a.closePollAction(null, fd({ id: "1" }))).rejects.toThrow("Forbidden");
    await expect(a.schedulePollAction(null, fd({ id: "1", optionId: "1" }))).rejects.toThrow("Forbidden");
    await expect(a.decidePollProposal(null, fd({ id: "1", decision: "approved" }))).rejects.toThrow("Forbidden");
    await expect(a.cancelPollAction(fd({ id: "1" }))).rejects.toThrow("Forbidden");
    asUser(null);
    const p = await import("@/app/actions/portal");
    await expect(p.voteOnPoll(fd({ pollId: "1", optionId: "1", answer: "yes" }))).rejects.toThrow("Forbidden");
  });

  it("an admin creates a dates poll with slots; the whole audience is notified once", async () => {
    const a = await import("@/app/actions/polls");
    asUser("Ada");
    openId = await createdId(a.createPoll(null, fd({ title: "D&D start", kind: "dates", slotStart: [local(12, 19), local(10, 19), local(11, 19)], slotEnd: [local(12, 22), local(10, 22), local(11, 22)], eventKind: "dnd", deadline: local(3, 12) })));
    const opts = await db.select().from(schema.pollOptions);
    expect(opts.filter((o) => o.pollId === openId).map((o) => o.sortOrder)).toEqual([0, 1, 2]);
    const sorted = opts.filter((o) => o.pollId === openId).sort((x, y) => x.sortOrder - y.sortOrder);
    expect(sorted[0].startAt!.getTime()).toBeLessThan(sorted[1].startAt!.getTime());
    for (const n of ["Vic", "Pia", "Zed"]) expect(await notesFor(ids[n])).toHaveLength(1);
    expect(await notesFor(ids.Ada)).toHaveLength(0); // the creator isn't told
    expect(sent.some((m) => m.to === "vic@example.com" && /Vote: D&D start/.test(m.subject))).toBe(true);
    const { notifyPollOpened } = await import("@/lib/polls-run");
    const poll = (await db.select().from(schema.polls))[0];
    expect(await notifyPollOpened(poll, ids.Ada)).toBe(0); // idempotent
  });

  it("validation: needs two options, valid dates, invitees for a selected audience", async () => {
    const a = await import("@/app/actions/polls");
    asUser("Ada");
    expect(await a.createPoll(null, fd({ title: "x", kind: "options", labels: "only one" }))).toMatchObject({ error: expect.stringMatching(/two options/) });
    expect(await a.createPoll(null, fd({ title: "x", kind: "dates", slotStart: [local(3, 19), local(4, 19)], slotEnd: [local(3, 18), local(4, 22)] }))).toMatchObject({ error: expect.stringMatching(/before it starts/) });
    expect(await a.createPoll(null, fd({ title: "x", kind: "options", labels: "a\nb", audience: "selected" }))).toMatchObject({ error: expect.stringMatching(/who can vote/i) });
    expect(await a.createPoll(null, fd({ title: "x", kind: "options", labels: "a\nb", deadline: local(-2, 12) }))).toMatchObject({ error: expect.stringMatching(/past/) });
  });

  it("a selected-audience poll is invisible to non-invitees everywhere", async () => {
    const a = await import("@/app/actions/polls");
    const pd = await import("@/lib/polls-data");
    const portalData = await import("@/lib/portal-data");
    asUser("Ada");
    selectedId = await createdId(a.createPoll(null, fd({ title: SECRET, description: "hidden details", kind: "options", labels: "Alpha\nBeta", audience: "selected", invitee: [String(ids.Vic)] })));
    expect(await notesFor(ids.Vic)).toHaveLength(2);
    expect(await notesFor(ids.Zed)).toHaveLength(1); // only the open-to-everyone poll
    expect(await pd.loadPoll(viewer("Zed"), selectedId)).toBeNull();
    expect(await pd.loadPoll(viewer("Vic"), selectedId)).not.toBeNull();
    const everything = async (n: string) => JSON.stringify([await pd.loadPollList(viewer(n)), await pd.loadOpenPolls(viewer(n)), await portalData.loadHome({ ...viewer(n), name: n }, new Date()), await portalData.loadNotifications({ ...viewer(n), name: n })]);
    expect(await everything("Zed")).not.toContain(SECRET);
    expect(await everything("Pia")).not.toContain(SECRET);
    expect(await everything("Vic")).toContain(SECRET);
    // email to non-invitees never mentions it either
    expect(sent.filter((m) => m.to !== "vic@example.com").some((m) => m.subject.includes(SECRET) || m.text.includes(SECRET))).toBe(false);
    // and they can't vote or comment
    const p = await import("@/app/actions/portal");
    asUser("Zed");
    const opt = (await db.select().from(schema.pollOptions)).find((o) => o.pollId === selectedId)!;
    await p.voteOnPoll(fd({ pollId: String(selectedId), optionId: String(opt.id), answer: "yes" }));
    expect((await db.select().from(schema.pollVotes)).filter((v) => v.pollId === selectedId)).toHaveLength(0);
    expect(await p.addPollComment(null, fd({ pollId: String(selectedId), body: "hi" }))).toMatchObject({ error: "Not found." });
    // pages: Zed's list and detail loaders give nothing
    const root = path.resolve(__dirname, "..");
    void root;
  });

  it("voting: three answers, change and clear; first names only for visitors; outsiders and closed polls rejected", async () => {
    const p = await import("@/app/actions/portal");
    const pd = await import("@/lib/polls-data");
    const opts = (await db.select().from(schema.pollOptions)).filter((o) => o.pollId === openId).sort((a, b) => a.sortOrder - b.sortOrder);
    const vote = (n: string, i: number, answer: string) => { asUser(n); return p.voteOnPoll(fd({ pollId: String(openId), optionId: String(opts[i].id), answer })); };
    await vote("Vic", 0, "yes"); await vote("Vic", 1, "if_need_be"); await vote("Vic", 2, "no");
    await vote("Pia", 0, "yes"); await vote("Pia", 1, "yes");
    await vote("Zed", 0, "if_need_be");
    await vote("Vic", 1, "yes"); // change
    await vote("Zed", 0, "clear");
    await vote("Zed", 0, "if_need_be");
    const view = (await pd.loadPoll(viewer("Zed"), openId))!;
    expect(view.options.map((o) => [o.result.yes, o.result.ifNeedBe, o.result.no, o.result.score])).toEqual([[2, 1, 0, 5], [2, 0, 0, 4], [0, 0, 1, 0]]);
    expect(view.options[0].best).toBe(true);
    expect(view.options[0].yes).toEqual(["Vic", "Pia"]); // first names only
    expect(view.options[0].myAnswer).toBe("if_need_be");
    expect(JSON.stringify(view)).not.toContain("Visitor");
    const adminView = (await pd.loadPoll(viewer("Ada"), openId))!;
    expect(adminView.options[0].yes).toContain("Vic Visitor");
    expect(adminView.voters).toBe(3);
    // an option from another poll is rejected
    const foreign = (await db.select().from(schema.pollOptions)).find((o) => o.pollId === selectedId)!;
    asUser("Vic");
    await p.voteOnPoll(fd({ pollId: String(openId), optionId: String(foreign.id), answer: "yes" }));
    expect((await db.select().from(schema.pollVotes)).filter((v) => v.optionId === foreign.id)).toHaveLength(0);
    // unique per option+user
    expect((await db.select().from(schema.pollVotes)).filter((v) => v.pollId === openId)).toHaveLength(6);
  });

  it("visitors can discuss in the poll; messages are visible to the audience", async () => {
    const p = await import("@/app/actions/portal");
    const pd = await import("@/lib/polls-data");
    asUser("Vic");
    expect(await p.addPollComment(null, fd({ pollId: String(openId), body: "Saturdays are best" }))).toMatchObject({ ok: true });
    const view = (await pd.loadPoll(viewer("Zed"), openId))!;
    expect(view.thread.map((c) => [c.author, c.body])).toEqual([["Vic", "Saturdays are best"]]);
    expect((await notesFor(ids.Ada, "comment")).length).toBe(1);
  });

  it("a visitor's suggestion stays hidden until an admin approves it", async () => {
    const p = await import("@/app/actions/portal");
    const a = await import("@/app/actions/polls");
    const pd = await import("@/lib/polls-data");
    asUser("Pia");
    expect(await p.proposePoll(null, fd({ title: "Which game?", kind: "options", labels: "Catan\nAzul" }))).toMatchObject({ ok: true });
    const prop = (await db.select().from(schema.polls)).find((x) => x.title === "Which game?")!;
    expect(prop.status).toBe("proposed");
    expect(await pd.loadPoll(viewer("Zed"), prop.id)).toBeNull();
    expect((await pd.loadPoll(viewer("Pia"), prop.id))!.status).toBe("proposed");
    expect((await pd.loadProposedPolls()).map((x) => x.id)).toContain(prop.id);
    expect((await notesFor(ids.Ada, "poll")).length).toBe(1); // inbox notice (request kind poll)
    expect(await notesFor(ids.Zed)).toHaveLength(1); // no new notification yet
    // visitors can't vote on a proposal
    asUser("Zed");
    const opt = (await db.select().from(schema.pollOptions)).find((o) => o.pollId === prop.id)!;
    await p.voteOnPoll(fd({ pollId: String(prop.id), optionId: String(opt.id), answer: "yes" }));
    expect((await db.select().from(schema.pollVotes)).filter((v) => v.pollId === prop.id)).toHaveLength(0);
    asUser("Ada");
    expect(await a.decidePollProposal(null, fd({ id: String(prop.id), decision: "approved" }))).toMatchObject({ ok: true });
    expect((await db.select().from(schema.polls)).find((x) => x.id === prop.id)!.status).toBe("open");
    expect((await notesFor(ids.Zed)).length).toBe(2);
    expect(await a.decidePollProposal(null, fd({ id: String(prop.id), decision: "declined" }))).toMatchObject({ error: expect.stringMatching(/no longer/) });
  });

  it("visitor proposals are rate limited", async () => {
    const p = await import("@/app/actions/portal");
    asUser("Zed");
    let last: unknown;
    for (let i = 0; i < 22; i++) last = await p.proposePoll(null, fd({ title: `idea ${i}`, kind: "options", labels: "a\nb" }));
    expect(last).toMatchObject({ error: expect.stringMatching(/lot of requests/) });
  });

  it("scheduling creates a public one-off event, RSVPs voters, links the poll and tells everyone", async () => {
    const a = await import("@/app/actions/polls");
    const opts = (await db.select().from(schema.pollOptions)).filter((o) => o.pollId === openId).sort((x, y) => x.sortOrder - y.sortOrder);
    asUser("Ada");
    expect(await a.schedulePollAction(null, fd({ id: String(openId), optionId: String(opts[0].id) }))).toMatchObject({ ok: true });
    const poll = (await db.select().from(schema.polls)).find((x) => x.id === openId)!;
    expect(poll.status).toBe("scheduled");
    const ev = (await db.select().from(schema.events)).find((e) => e.id === poll.resultEventId)!;
    expect(ev).toMatchObject({ title: "D&D start", kind: "dnd", visibility: "public", status: "confirmed", recurrence: "none" });
    expect(ev.startAt.getTime()).toBe(opts[0].startAt!.getTime());
    const rsvps = (await db.select().from(schema.eventRsvps)).filter((r) => r.eventId === ev.id);
    const by = (n: string) => rsvps.find((r) => r.userId === ids[n])?.rsvp;
    expect([by("Vic"), by("Pia"), by("Zed")]).toEqual(["yes", "yes", "maybe"]);
    expect(rsvps[0].occurrenceStart.getTime()).toBe(ev.startAt.getTime());
    for (const n of ["Vic", "Pia", "Zed"]) expect((await notesFor(ids[n])).some((x) => /Scheduled: D&D start/.test(x.title))).toBe(true);
    // not twice, and option polls can't be scheduled
    expect(await a.schedulePollAction(null, fd({ id: String(openId), optionId: String(opts[1].id) }))).toMatchObject({ error: expect.stringMatching(/already finished/) });
    expect(await a.schedulePollAction(null, fd({ id: String(selectedId), optionId: "1" }))).toMatchObject({ error: expect.stringMatching(/Only date polls/) });
    expect((await db.select().from(schema.events)).filter((e) => e.title === "D&D start")).toHaveLength(1);
  });

  it("an option poll closes with a result and stops accepting votes", async () => {
    const a = await import("@/app/actions/polls");
    const p = await import("@/app/actions/portal");
    const opts = (await db.select().from(schema.pollOptions)).filter((o) => o.pollId === selectedId);
    asUser("Vic");
    await p.voteOnPoll(fd({ pollId: String(selectedId), optionId: String(opts[0].id), answer: "yes" }));
    asUser("Ada");
    expect(await a.closePollAction(null, fd({ id: String(selectedId), winnerOptionId: String(opts[0].id) }))).toMatchObject({ ok: true });
    const poll = (await db.select().from(schema.polls)).find((x) => x.id === selectedId)!;
    expect(poll).toMatchObject({ status: "closed", resultText: "Winner: Alpha" });
    asUser("Vic");
    await p.voteOnPoll(fd({ pollId: String(selectedId), optionId: String(opts[1].id), answer: "yes" }));
    expect((await db.select().from(schema.pollVotes)).filter((v) => v.optionId === opts[1].id)).toHaveLength(0);
    expect((await notesFor(ids.Vic)).some((x) => /Poll closed/.test(x.title))).toBe(true);
  });

  it("daily job: reminds non-voters 24h before the deadline once, and auto-closes past deadlines without scheduling", async () => {
    const { runPollsDaily } = await import("@/lib/polls-run");
    const now = new Date();
    const [soon] = await db.insert(schema.polls).values({ title: "Soon", kind: "options", createdById: ids.Ada, status: "open", deadline: new Date(now.getTime() + 20 * 3600_000) }).returning();
    const [later] = await db.insert(schema.polls).values({ title: "Later", kind: "options", createdById: ids.Ada, status: "open", deadline: new Date(now.getTime() + 5 * DAY) }).returning();
    const [late] = await db.insert(schema.polls).values({ title: "Overdue", kind: "dates", createdById: ids.Ada, status: "open", deadline: new Date(now.getTime() - 3600_000) }).returning();
    const [o1] = await db.insert(schema.pollOptions).values({ pollId: soon.id, label: "A" }).returning();
    await db.insert(schema.pollOptions).values([{ pollId: soon.id, label: "B" }, { pollId: late.id, startAt: new Date(now.getTime() + DAY), endAt: new Date(now.getTime() + DAY + 3600_000) }]);
    await db.insert(schema.pollVotes).values({ pollId: soon.id, optionId: o1.id, userId: ids.Vic, answer: "yes" });
    const eventsBefore = (await db.select().from(schema.events)).length;
    const r1 = await runPollsDaily(now);
    expect(r1).toEqual({ closed: 1, reminders: 2 }); // Pia and Zed, not Vic
    expect((await notesFor(ids.Pia)).some((x) => x.title === "Last call: Soon")).toBe(true);
    expect((await notesFor(ids.Vic)).some((x) => x.title === "Last call: Soon")).toBe(false);
    expect((await notesFor(ids.Zed)).some((x) => x.title === "Last call: Later")).toBe(false);
    expect((await db.select().from(schema.polls)).find((x) => x.id === late.id)!.status).toBe("closed");
    expect((await db.select().from(schema.events)).length).toBe(eventsBefore); // no scheduling
    const r2 = await runPollsDaily(now);
    expect(r2).toEqual({ closed: 0, reminders: 0 }); // idempotent
    void later;
  });

  it("the daily cron route runs the polls job", async () => {
    const { runDaily } = await import("@/lib/cron-daily");
    const res = await runDaily();
    expect(res.jobs.find((j) => j.name === "polls")).toMatchObject({ ok: true });
  });

  it("deleting a poll's event keeps the poll; cancelling is final", async () => {
    const a = await import("@/app/actions/polls");
    const { eq } = await import("drizzle-orm");
    const poll = (await db.select().from(schema.polls)).find((x) => x.id === openId)!;
    await db.delete(schema.events).where(eq(schema.events.id, poll.resultEventId!));
    expect((await db.select().from(schema.polls)).find((x) => x.id === openId)!.resultEventId).toBeNull();
    asUser("Ada");
    const [x] = await db.insert(schema.polls).values({ title: "Cancel me", kind: "options", createdById: ids.Ada }).returning();
    await a.cancelPollAction(fd({ id: String(x.id) }));
    expect((await db.select().from(schema.polls)).find((y) => y.id === x.id)!.status).toBe("cancelled");
  });
});
