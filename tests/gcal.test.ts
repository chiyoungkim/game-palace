import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { classifyImportTitle, fromGoogle, googleIdFor, hashPayload, identityOf, keyFor, mapRecurrence, toGoogleBody, awayNote, type GEvent } from "@/lib/gcal-map";
import { GoogleGone, setCalendarClientFactory, type CalendarClient, type ListPage } from "@/lib/gcal-client";

let currentUid: number | null = null;
const afterQueue: (() => unknown)[] = [];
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
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => { afterQueue.push(fn); } }));

const TZ = "America/New_York";
const NOW = new Date("2026-11-01T15:00:00Z");
const KEY = Buffer.alloc(32, 7).toString("base64");
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

/** In-memory Google Calendar: a change log drives sync tokens, like the real API. */
class FakeGoogle implements CalendarClient {
  events = new Map<string, GEvent>();
  log: { v: number; id: string }[] = [];
  v = 0;
  clock = new Date("2026-11-01T15:00:00Z");
  calls = { upsert: 0, patch: 0, delete: 0, list: 0, watch: 0 };
  shared: string[] = [];
  revoked = false;
  stopped: string[] = [];
  failUpsert = false;
  failWith: Error | null = null;
  instances: Record<string, GEvent[]> = {};
  private touch(id: string) { this.v++; this.log.push({ v: this.v, id }); }
  private stamp(e: GEvent) { e.updated = this.clock.toISOString(); }
  async createCalendar() { return { id: "cal-1" }; }
  async listEvents(_c: string, o: { syncToken?: string | null; pageToken?: string }): Promise<ListPage> {
    this.calls.list++;
    if (o.syncToken === "expired") throw new GoogleGone();
    const since = o.syncToken ? Number(o.syncToken.slice(1)) : 0;
    const ids = [...new Set(this.log.filter((l) => l.v > since).map((l) => l.id))];
    let items = ids.map((id) => this.events.get(id) ?? ({ id, status: "cancelled" } as GEvent));
    if (!o.syncToken) items = items.filter((i) => i.status !== "cancelled");
    return { items: structuredClone(items), nextSyncToken: `v${this.v}` };
  }
  async listInstances(_c: string, id: string) { return structuredClone(this.instances[id] ?? []); }
  async upsertEvent(_c: string, body: GEvent) {
    this.calls.upsert++;
    if (this.failWith) throw this.failWith;
    if (this.failUpsert) throw new Error("Google Calendar POST /events failed (500): backend error");
    const e = structuredClone(body);
    this.stamp(e);
    this.events.set(e.id, e);
    this.touch(e.id);
    return e;
  }
  async patchEvent(_c: string, id: string, patch: Partial<GEvent>) {
    this.calls.patch++;
    const cur = this.events.get(id);
    if (!cur) throw new Error("Google Calendar PATCH /events failed (404): Not Found");
    const e = { ...cur, ...structuredClone(patch) } as GEvent;
    this.stamp(e);
    this.events.set(id, e);
    this.touch(id);
    return e;
  }
  async deleteEvent(_c: string, id: string) { this.calls.delete++; if (this.events.delete(id)) this.touch(id); }
  async watch() { this.calls.watch++; return { resourceId: "res-1", expiration: new Date(NOW.getTime() + 7 * 86400_000) }; }
  async stopChannel(id: string) { this.stopped.push(id); }
  async shareCalendar(_c: string, email: string) { this.shared.push(email); }
  async revoke() { this.revoked = true; }
  // what a person does in Google Calendar
  userEdit(id: string, patch: Partial<GEvent>) { const e = this.events.get(id)!; Object.assign(e, structuredClone(patch)); this.stamp(e); this.touch(id); }
  userDelete(id: string) { this.stamp(this.events.get(id)!); this.events.delete(id); this.touch(id); }
  userCreate(e: GEvent) { const c = structuredClone(e); this.stamp(c); this.events.set(c.id, c); this.touch(c.id); }
  byKey(key: string) { return [...this.events.values()].find((e) => identityOf(e)?.key === key); }
  ofType(t: string) { return [...this.events.values()].filter((e) => e.extendedProperties?.private?.gpType === t); }
}

describe("mapping (pure)", () => {
  it("event ids are deterministic and use only the characters Google allows", () => {
    const id = googleIdFor("event:5:2026-11-05T23:00:00.000Z");
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(googleIdFor("event:5:2026-11-05T23:00:00.000Z")).toBe(id);
    expect(googleIdFor("stay:5")).not.toBe(googleIdFor("stay:6"));
  });
  it("app -> Google -> payload round-trips and the footer link is ignored", () => {
    const item = { key: keyFor.event(3, "2026-11-05T23:00:00.000Z"), type: "event" as const, id: 3, occurrence: "2026-11-05T23:00:00.000Z", updatedAt: NOW, payload: { title: "D&D", description: "Bring dice", allDay: false, start: "2026-11-05T23:00Z", end: "2026-11-06T02:00Z" } };
    const body = toGoogleBody(item, TZ, "\n\n— Game Palace: https://x.test/events/3");
    expect(body.extendedProperties?.private).toEqual({ gpType: "event", gpId: "3", gpOccurrence: "2026-11-05T23:00:00.000Z" });
    expect(body.start).toEqual({ dateTime: "2026-11-05T23:00:00Z", timeZone: TZ });
    expect(fromGoogle(body, TZ)).toEqual(item.payload);
    expect(identityOf(body)?.key).toBe(item.key);
    expect(hashPayload(item.payload)).toBe(hashPayload(fromGoogle(body, TZ)!));
    // Google may return the same instant with an offset
    expect(fromGoogle({ ...body, start: { dateTime: "2026-11-05T18:00:00-05:00" }, end: { dateTime: "2026-11-05T21:00:00-05:00" } }, TZ)).toEqual(item.payload);
  });
  it("titles typed in Google become away / not hosting blocks", () => {
    expect(classifyImportTitle("Away")).toBe("away");
    expect(classifyImportTitle("away in Chicago")).toBe("away");
    expect(classifyImportTitle("✈ Trip")).toBe("away");
    expect(classifyImportTitle("Not hosting this weekend")).toBe("not_hosting");
    expect(classifyImportTitle("Awayday planning")).toBe("event");
    expect(classifyImportTitle("Movie night")).toBe("event");
    expect(awayNote("✈ Away · Chicago")).toBe("Chicago");
    expect(awayNote("Away")).toBeNull();
  });
  it("maps the repeat rules we support and refuses the rest", () => {
    const thu = new Date("2026-11-05T23:00:00Z"); // Thu Nov 5, 6pm New York
    expect(mapRecurrence(["RRULE:FREQ=WEEKLY"], thu, TZ)).toMatchObject({ recurrence: "weekly", recurrenceEndsOn: null, recurrenceCount: null });
    expect(mapRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=TH;COUNT=6"], thu, TZ)).toMatchObject({ recurrence: "weekly", recurrenceCount: 6 });
    expect(mapRecurrence(["RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231"], thu, TZ)).toMatchObject({ recurrence: "every_2_weeks", recurrenceEndsOn: "2026-12-31" });
    expect(mapRecurrence(["RRULE:FREQ=MONTHLY"], thu, TZ)?.recurrence).toBe("monthly_by_date");
    expect(mapRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=1TH"], thu, TZ)?.recurrence).toBe("monthly_by_weekday");
    expect(mapRecurrence(["RRULE:FREQ=MONTHLY;BYDAY=2TH"], thu, TZ)).toBeNull(); // Nov 5 is the 1st Thursday
    expect(mapRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO,TH"], thu, TZ)).toBeNull();
    expect(mapRecurrence(["RRULE:FREQ=WEEKLY;BYDAY=MO"], thu, TZ)).toBeNull();
    expect(mapRecurrence(["RRULE:FREQ=DAILY"], thu, TZ)).toBeNull();
    expect(mapRecurrence(["RRULE:FREQ=WEEKLY", "EXDATE:20261112T230000Z"], thu, TZ)).toBeNull();
  });
});

describe("Google Calendar sync (real DB, mocked Google)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const g = new FakeGoogle();
  const asUser = (n: string | null) => { currentUid = n ? ids[n] : null; };
  let sync: typeof import("@/lib/gcal-sync");
  const run = (reason = "test") => sync.runSync({ now: NOW, reason });
  const conn = async () => (await sync.getConnection())!;
  const logs = async () => db.select().from(schema.calendarSyncLog);
  let stayId = 0, oneOffId = 0, weeklyId = 0, awayId = 0, choreId = 0;
  const WEEK_FIRST = "2026-11-05T23:00:00.000Z";

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    process.env.APP_ENCRYPTION_KEY = KEY;
    process.env.APP_URL = "https://palace.test";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Bo Boss", email: "bo@example.com", role: "admin" },
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
      { name: "Pia Partner", email: "pia@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    const { ensureSettings } = await import("@/lib/data");
    await ensureSettings();
    const [room] = await db.insert(schema.rooms).values({ name: "Library Loft", sleeps: 2, kind: "house" }).returning();
    const [st] = await db.insert(schema.stays).values({ guestId: ids.Vic, roomId: room.id, arriveAt: new Date("2026-11-10T20:00:00Z"), departAt: new Date("2026-11-13T16:00:00Z"), status: "approved", hostNotes: "Dog: Biscuit" }).returning();
    stayId = st.id;
    const [ev1] = await db.insert(schema.events).values({ title: "Board game night", kind: "game_night", startAt: new Date("2026-11-14T00:00:00Z"), endAt: new Date("2026-11-14T03:00:00Z"), visibility: "public", status: "confirmed" }).returning();
    oneOffId = ev1.id;
    const [ev2] = await db.insert(schema.events).values({ title: "D&D weekly", kind: "dnd", startAt: new Date(WEEK_FIRST), endAt: new Date("2026-11-06T02:00:00Z"), visibility: "public", status: "confirmed", recurrence: "weekly" }).returning();
    weeklyId = ev2.id;
    const [av] = await db.insert(schema.hostAvailability).values({ kind: "away", startAt: new Date("2026-11-20T14:00:00Z"), endAt: new Date("2026-11-22T14:00:00Z"), note: "Chicago" }).returning();
    awayId = av.id;
    const [ch] = await db.insert(schema.chores).values({ title: "Vacuum", scheduleType: "fixed", recurrence: "weekly", weekdays: [2], startDate: "2026-11-01" }).returning();
    choreId = ch.id;
    setCalendarClientFactory(() => g);
    sync = await import("@/lib/gcal-sync");
  });

  it("refresh tokens are stored AES-256-GCM encrypted and round-trip", async () => {
    const { saveConnection } = sync;
    await saveConnection({ userId: ids.Ada, googleEmail: "ada@gmail.example", refreshToken: "1//super-secret-refresh-token", scope: "x" }, g, TZ);
    const c = await conn();
    expect(c.calendarId).toBe("cal-1");
    expect(c.refreshTokenEnc).not.toContain("super-secret");
    expect(Buffer.from(c.refreshTokenEnc, "base64").subarray(0, 4).toString()).toBe("GPE1");
    expect(sync.decryptToken(c.refreshTokenEnc)).toBe("1//super-secret-refresh-token");
    const { decryptString, parseKey } = await import("@/lib/crypto");
    expect(() => decryptString(c.refreshTokenEnc, parseKey(Buffer.alloc(32, 9).toString("base64")))).toThrow();
    // the token must not appear anywhere in the dump of the table either
    expect(JSON.stringify(await db.select().from(schema.calendarConnections))).not.toContain("super-secret");
  });

  it("first sync pushes stays, event occurrences, away blocks and chores with their identity", async () => {
    const r = await run();
    expect(r.ok).toBe(true);
    const desired = await sync.buildDesired(NOW, true);
    expect(g.events.size).toBe(desired.size);
    const stay = g.byKey(keyFor.stay(stayId))!;
    expect(stay.summary).toBe("\u{1F6CF} Vic · Library Loft");
    expect(stay.description).toContain("Dog: Biscuit");
    expect(stay.extendedProperties?.private).toEqual({ gpType: "stay", gpId: String(stayId), gpOccurrence: "" });
    expect(g.ofType("event").filter((e) => e.extendedProperties!.private!.gpId === String(weeklyId)).length).toBeGreaterThan(20); // each date is its own event
    expect(new Set(g.ofType("event").map((e) => e.extendedProperties!.private!.gpOccurrence)).size).toBe(g.ofType("event").length);
    const away = g.byKey(keyFor.away(awayId))!;
    expect(away.summary).toBe("✈ Away · Chicago");
    expect(g.ofType("chore").length).toBeGreaterThan(10);
    expect(g.ofType("chore")[0].start?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/); // all-day
    expect(g.calls.watch).toBe(1); // https site: push notifications started
    expect((await conn()).channelId).toBeTruthy();
    expect((await conn()).syncToken).toMatch(/^v\d+$/);
    expect((await conn()).lastSyncOk).toBe(true);
  });

  it("is idempotent: syncing again, replaying the outbox, or losing the link rows creates no duplicates", async () => {
    const before = { ...g.calls };
    const size = g.events.size;
    expect((await run()).ok).toBe(true);
    expect(g.calls.upsert).toBe(before.upsert);
    expect(g.calls.patch).toBe(before.patch);
    expect(g.calls.delete).toBe(before.delete);
    // outbox: many touches queue one reconcile; processing it twice sends nothing new
    await sync.enqueueCalendarSync("a");
    await sync.enqueueCalendarSync("b");
    expect((await db.select().from(schema.calendarOutbox)).filter((o) => o.status === "pending")).toHaveLength(1);
    await sync.processOutbox(NOW);
    expect((await db.select().from(schema.calendarOutbox)).filter((o) => o.status === "pending")).toHaveLength(0);
    expect(await sync.processOutbox(NOW)).toBeNull();
    expect(g.calls.upsert).toBe(before.upsert);
    // forget every link (a crash before they were saved): the app re-adopts the same Google events
    const idsBefore = [...g.events.keys()].sort();
    await db.delete(schema.calendarEventLinks);
    expect((await run()).ok).toBe(true);
    expect(g.events.size).toBe(size);
    expect([...g.events.keys()].sort()).toEqual(idsBefore); // same ids: re-sent in place, never duplicated
    expect((await db.select().from(schema.calendarEventLinks)).length).toBe(size);
  });

  it("an app change is sent once, as an update of the same Google event", async () => {
    await db.update(schema.events).set({ title: "Board game night!" }).where((await import("drizzle-orm")).eq(schema.events.id, oneOffId));
    const patches = g.calls.patch;
    expect((await run()).ok).toBe(true);
    expect(g.calls.patch).toBe(patches + 1);
    expect(g.byKey(keyFor.event(oneOffId, new Date("2026-11-14T00:00:00Z")))!.summary).toBe("Board game night!");
    expect((await run()).ok).toBe(true);
    expect(g.calls.patch).toBe(patches + 1);
  });

  it("a moved Google instance of a repeating event becomes a one-date override in the app (and settles)", async () => {
    const { eq } = await import("drizzle-orm");
    const second = new Date(new Date(WEEK_FIRST).getTime() + 7 * 86400_000);
    const e = g.byKey(keyFor.event(weeklyId, second))!;
    g.clock = new Date("2026-11-02T10:00:00Z");
    g.userEdit(e.id, { start: { dateTime: "2026-11-13T00:00:00Z" }, end: { dateTime: "2026-11-13T03:00:00Z" }, summary: "D&D (special)" });
    expect((await run()).ok).toBe(true);
    const ov = (await db.select().from(schema.eventOccurrenceOverrides).where(eq(schema.eventOccurrenceOverrides.eventId, weeklyId)))[0];
    expect(ov.status).toBe("modified");
    expect(ov.originalStart.toISOString()).toBe(second.toISOString());
    expect(ov.startAt?.toISOString()).toBe("2026-11-13T00:00:00.000Z");
    expect(ov.title).toBe("D&D (special)");
    // the series itself is untouched
    const series = (await db.select().from(schema.events).where(eq(schema.events.id, weeklyId)))[0];
    expect(series.title).toBe("D&D weekly");
    expect(series.startAt.toISOString()).toBe(WEEK_FIRST);
    // no ping-pong afterwards
    const { patch, upsert } = g.calls;
    expect((await run()).ok).toBe(true);
    expect(g.calls.patch).toBe(patch);
    expect(g.calls.upsert).toBe(upsert);
    // the same identity still maps to the same Google event
    expect(g.byKey(keyFor.event(weeklyId, second))!.id).toBe(e.id);
  });

  it("deleting one date in Google cancels that date only; deleting a one-off cancels the event", async () => {
    const { eq } = await import("drizzle-orm");
    const third = new Date(new Date(WEEK_FIRST).getTime() + 14 * 86400_000);
    g.userDelete(g.byKey(keyFor.event(weeklyId, third))!.id);
    g.userDelete(g.byKey(keyFor.event(oneOffId, new Date("2026-11-14T00:00:00Z")))!.id);
    expect((await run()).ok).toBe(true);
    const ovs = await db.select().from(schema.eventOccurrenceOverrides).where(eq(schema.eventOccurrenceOverrides.eventId, weeklyId));
    expect(ovs.find((o) => o.originalStart.getTime() === third.getTime())?.status).toBe("cancelled");
    expect((await db.select().from(schema.events).where(eq(schema.events.id, weeklyId)))[0].status).toBe("confirmed");
    expect((await db.select().from(schema.events).where(eq(schema.events.id, oneOffId)))[0].status).toBe("cancelled");
    expect(g.byKey(keyFor.event(weeklyId, third))).toBeUndefined(); // and it is not re-created
  });

  it("away blocks: a time edit applies, a delete removes the block", async () => {
    const { eq } = await import("drizzle-orm");
    g.userEdit(g.byKey(keyFor.away(awayId))!.id, { start: { dateTime: "2026-11-20T16:00:00Z" }, end: { dateTime: "2026-11-23T16:00:00Z" }, summary: "something else" });
    expect((await run()).ok).toBe(true);
    const row = (await db.select().from(schema.hostAvailability).where(eq(schema.hostAvailability.id, awayId)))[0];
    expect(row.startAt.toISOString()).toBe("2026-11-20T16:00:00.000Z");
    expect(row.endAt.toISOString()).toBe("2026-11-23T16:00:00.000Z");
    expect(row.note).toBe("Chicago"); // only the times come back
    expect(g.byKey(keyFor.away(awayId))!.summary).toBe("✈ Away · Chicago"); // the title is put back
    g.userDelete(g.byKey(keyFor.away(awayId))!.id);
    expect((await run()).ok).toBe(true);
    expect(await db.select().from(schema.hostAvailability).where(eq(schema.hostAvailability.id, awayId))).toHaveLength(0);
  });

  it("stays are app-authoritative: an edit is undone in Google and admins are told; a delete is re-created", async () => {
    const { eq } = await import("drizzle-orm");
    const gid = g.byKey(keyFor.stay(stayId))!.id;
    g.userEdit(gid, { start: { dateTime: "2026-11-09T20:00:00Z" }, summary: "Vic moved" });
    expect((await run()).ok).toBe(true);
    const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0];
    expect(stay.arriveAt.toISOString()).toBe("2026-11-10T20:00:00.000Z"); // unchanged
    expect(g.byKey(keyFor.stay(stayId))!.summary).toBe("\u{1F6CF} Vic · Library Loft");
    expect(g.byKey(keyFor.stay(stayId))!.start?.dateTime).toBe("2026-11-10T20:00:00Z");
    const notes = (await db.select().from(schema.notifications)).filter((n) => n.title === "Stay changes must be made in the app");
    expect(notes.map((n) => n.userId).sort()).toEqual([ids.Ada, ids.Bo].sort());
    g.userDelete(gid);
    expect((await run()).ok).toBe(true);
    expect(g.byKey(keyFor.stay(stayId))).toBeTruthy();
    expect((await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0].status).toBe("approved");
  });

  it("deleting a chore day in Google skips that time", async () => {
    const { eq, and } = await import("drizzle-orm");
    const c = g.ofType("chore")[0];
    const day = c.extendedProperties!.private!.gpOccurrence;
    g.userDelete(c.id);
    expect((await run()).ok).toBe(true);
    const skips = await db.select().from(schema.choreCompletions).where(and(eq(schema.choreCompletions.choreId, choreId), eq(schema.choreCompletions.skipped, true)));
    expect(skips.map((s) => s.forDate)).toContain(day);
    expect(g.byKey(keyFor.chore(choreId, day))).toBeUndefined();
  });

  it("new events made in Google are imported (admins only); Away/Not hosting titles become blocks", async () => {
    const { eq } = await import("drizzle-orm");
    g.clock = new Date("2026-11-03T10:00:00Z");
    g.userCreate({ id: "usercreated1", summary: "Dentist", description: "bring forms", start: { dateTime: "2026-11-18T15:00:00Z" }, end: { dateTime: "2026-11-18T16:00:00Z" } });
    g.userCreate({ id: "usercreated2", summary: "Away in Denver", start: { date: "2026-12-01" }, end: { date: "2026-12-04" } });
    g.userCreate({ id: "usercreated3", summary: "Not hosting", start: { date: "2026-12-10" }, end: { date: "2026-12-12" } });
    g.userCreate({ id: "usercreated4", summary: "✈ Ski trip", start: { date: "2027-01-05" }, end: { date: "2027-01-08" } });
    expect((await run()).ok).toBe(true);
    const dentist = (await db.select().from(schema.events).where(eq(schema.events.title, "Dentist")))[0];
    expect(dentist).toMatchObject({ kind: "other", visibility: "admins_only", status: "confirmed", description: "bring forms", recurrence: "none" });
    expect(dentist.proposedById).toBe(ids.Ada);
    const blocks = await db.select().from(schema.hostAvailability);
    expect(blocks.find((b) => b.note === "in Denver")?.kind).toBe("away");
    expect(blocks.filter((b) => b.kind === "not_hosting")).toHaveLength(1);
    expect(blocks.filter((b) => b.kind === "away" && b.startAt.toISOString().startsWith("2027-01"))).toHaveLength(1);
    // the Google events now carry the app's identity and canonical titles, and settle
    expect(g.events.get("usercreated1")!.extendedProperties?.private?.gpType).toBe("event");
    expect(g.events.get("usercreated2")!.summary).toBe("✈ Away · in Denver");
    expect(g.events.get("usercreated3")!.summary).toBe("Not hosting");
    const upserts = g.calls.upsert;
    const patches = g.calls.patch;
    expect((await run()).ok).toBe(true);
    expect(g.calls.upsert).toBe(upserts);
    expect(g.calls.patch).toBe(patches);
    expect((await db.select().from(schema.events).where(eq(schema.events.title, "Dentist")))).toHaveLength(1);
  });

  it("a repeating event created in Google keeps its rule when it maps; otherwise it is imported as dated copies", async () => {
    const { eq } = await import("drizzle-orm");
    g.clock = new Date("2026-11-04T10:00:00Z");
    g.userCreate({ id: "repeat1", summary: "Movie club", start: { dateTime: "2026-11-19T00:00:00Z" }, end: { dateTime: "2026-11-19T02:00:00Z" }, recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"] });
    g.userCreate({ id: "repeat2", summary: "Dog walk", start: { dateTime: "2026-11-20T13:00:00Z" }, end: { dateTime: "2026-11-20T14:00:00Z" }, recurrence: ["RRULE:FREQ=DAILY;COUNT=3"] });
    g.instances["repeat2"] = [0, 1, 2].map((i) => ({ id: `repeat2_${i}`, summary: "Dog walk", start: { dateTime: `2026-11-${20 + i}T13:00:00Z` }, end: { dateTime: `2026-11-${20 + i}T14:00:00Z` } }));
    expect((await run()).ok).toBe(true);
    const club = (await db.select().from(schema.events).where(eq(schema.events.title, "Movie club")))[0];
    expect(club).toMatchObject({ recurrence: "weekly", recurrenceCount: 4, visibility: "admins_only" });
    expect(g.events.has("repeat1")).toBe(false); // replaced by app-owned dates
    expect(g.ofType("event").filter((e) => e.summary === "Movie club")).toHaveLength(4);
    const walks = await db.select().from(schema.events).where(eq(schema.events.title, "Dog walk"));
    expect(walks).toHaveLength(3);
    expect(walks.every((w) => w.recurrence === "none")).toBe(true);
    expect(g.events.has("repeat2")).toBe(false);
    expect(g.ofType("event").filter((e) => e.summary === "Dog walk")).toHaveLength(3);
  });

  it("conflicts: the later writer wins and the sync log says so", async () => {
    const { eq } = await import("drizzle-orm");
    const key = keyFor.event(weeklyId, new Date(new Date(WEEK_FIRST).getTime() + 21 * 86400_000));
    const gid = g.byKey(key)!.id;
    // 1) Google edit is newer than the app edit -> Google wins
    await db.update(schema.events).set({ description: "app note", updatedAt: new Date("2026-11-04T09:00:00Z") }).where(eq(schema.events.id, weeklyId));
    g.clock = new Date("2026-11-04T12:00:00Z");
    g.userEdit(gid, { summary: "Google title wins" });
    expect((await run()).ok).toBe(true);
    const ov = (await db.select().from(schema.eventOccurrenceOverrides).where(eq(schema.eventOccurrenceOverrides.eventId, weeklyId))).find((o) => o.title === "Google title wins");
    expect(ov).toBeTruthy();
    // 2) App edit is newer than the Google edit -> app wins, Google is restored
    const one = (await db.select().from(schema.events).where(eq(schema.events.title, "Dentist")))[0];
    const oneKey = keyFor.event(one.id, one.startAt);
    g.clock = new Date("2026-11-04T13:00:00Z");
    g.userEdit(g.byKey(oneKey)!.id, { summary: "Dentist (google)" });
    await db.update(schema.events).set({ title: "Dentist (app)", updatedAt: new Date("2026-11-04T14:00:00Z") }).where(eq(schema.events.id, one.id));
    expect((await run()).ok).toBe(true);
    expect((await db.select().from(schema.events).where(eq(schema.events.id, one.id)))[0].title).toBe("Dentist (app)");
    expect(g.byKey(oneKey)!.summary).toBe("Dentist (app)");
    const log = (await logs()).filter((l) => l.action === "conflict").map((l) => l.detail ?? "");
    expect(log.some((d) => d.includes("Google change is newer"))).toBe(true);
    expect(log.some((d) => d.includes("app change is newer"))).toBe(true);
  });

  it("a 410 from Google triggers a full resync that duplicates nothing", async () => {
    const { eq } = await import("drizzle-orm");
    const events = (await db.select().from(schema.events)).length;
    const blocks = (await db.select().from(schema.hostAvailability)).length;
    const size = g.events.size;
    await db.update(schema.calendarConnections).set({ syncToken: "expired" }).where(eq(schema.calendarConnections.id, (await conn()).id));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.pull?.resynced).toBe(true);
    expect((await conn()).syncToken).toMatch(/^v\d+$/);
    expect((await logs()).some((l) => l.action === "resync")).toBe(true);
    expect((await db.select().from(schema.events)).length).toBe(events);
    expect((await db.select().from(schema.hostAvailability)).length).toBe(blocks);
    expect(g.events.size).toBe(size);
  });

  it("failures are recorded, reported to error alerts, retried later, and one failing job does not stop the others", async () => {
    await db.update(schema.stays).set({ hostNotes: "Dog: Biscuit, late" }).where((await import("drizzle-orm")).eq(schema.stays.id, stayId));
    await sync.enqueueCalendarSync("test");
    g.failUpsert = true;
    await db.update(schema.events).set({ title: "Dentist (app 2)" }).where((await import("drizzle-orm")).eq(schema.events.title, "Dentist (app)"));
    await db.insert(schema.hostAvailability).values({ kind: "away", startAt: new Date("2026-12-20T14:00:00Z"), endAt: new Date("2026-12-21T14:00:00Z") });
    const { runDaily } = await import("@/lib/cron-daily");
    const daily = await runDaily(NOW);
    const cal = daily.jobs.find((j) => j.name === "calendar")!;
    expect(cal.ok).toBe(false);
    expect(daily.jobs.filter((j) => j.name !== "calendar" && j.ok).length).toBeGreaterThanOrEqual(3);
    const c = await conn();
    expect(c.lastSyncOk).toBe(false);
    expect(c.lastError).toBeTruthy();
    const errs = await db.select().from(schema.appErrors);
    expect(errs.some((e) => e.source === "sync" && e.message.includes("Google Calendar sync failed"))).toBe(true);
    const outbox = (await db.select().from(schema.calendarOutbox)).filter((o) => o.status === "pending");
    expect(outbox).toHaveLength(1);
    expect(outbox[0].attempts).toBeGreaterThan(0);
    // the daily job (or Sync now) retries once Google is back
    g.failUpsert = false;
    const retry = await sync.dailyCalendarJob(NOW);
    expect(retry).toEqual({ ok: true });
    expect((await conn()).lastSyncOk).toBe(true);
    expect((await db.select().from(schema.calendarOutbox)).filter((o) => o.status === "pending")).toHaveLength(0);
  });

  it("a Google error is logged with its status code and reason, summarised in the error, and no link is saved for the failed item", async () => {
    const { GoogleApiError } = await import("@/lib/gcal-client");
    await db.insert(schema.hostAvailability).values({ kind: "away", startAt: new Date("2027-01-10T14:00:00Z"), endAt: new Date("2027-01-11T14:00:00Z"), note: "Brand new" });
    const linksBefore = (await db.select().from(schema.calendarEventLinks)).length;
    g.failWith = new GoogleApiError(409, "duplicate", "POST", "/calendars/cal-1/events", "The requested identifier already exists.");
    const r = await run("log-test");
    expect(r.ok).toBe(false);
    const rows = (await logs()).filter((l) => l.httpStatus === 409);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toMatchObject({ ok: false, reason: "duplicate", direction: "push" });
    expect(rows[0].detail).toContain("409");
    expect((await conn()).lastError).toMatch(/could not be pushed to Google \(409 duplicate/);
    expect((await db.select().from(schema.calendarEventLinks)).length).toBe(linksBefore); // nothing recorded as synced
    // once Google accepts it, the next reconcile sends it once and a further one sends nothing
    g.failWith = null;
    expect((await run("recover")).ok).toBe(true);
    const after = { ...g.calls };
    expect((await run("again")).ok).toBe(true);
    expect(g.calls.upsert).toBe(after.upsert);
    expect(g.calls.patch).toBe(after.patch);
    expect(g.calls.delete).toBe(after.delete);
  });

  it("the throttle: dashboard loads only sync when the last sync is more than 5 minutes old", async () => {
    afterQueue.length = 0;
    const c = await conn();
    expect(await sync.maybeSyncInBackground(new Date(c.lastSyncAt!.getTime() + 60_000))).toBe(false);
    expect(afterQueue).toHaveLength(0);
    expect(await sync.maybeSyncInBackground(new Date(c.lastSyncAt!.getTime() + 6 * 60_000))).toBe(true);
    expect(afterQueue).toHaveLength(1);
    afterQueue.length = 0;
  });

  it("the webhook only accepts the right channel id and secret token, and only triggers a sync", async () => {
    const c = await conn();
    const ok = { channelId: c.channelId, token: c.channelToken, state: "exists" };
    expect(await sync.checkWebhook(ok)).toBe("sync");
    expect(await sync.checkWebhook({ ...ok, state: "sync" })).toBe("ignored");
    expect(await sync.checkWebhook({ ...ok, token: "wrong" })).toBe("bad");
    expect(await sync.checkWebhook({ ...ok, channelId: "other" })).toBe("bad");
    expect(await sync.checkWebhook({ channelId: null, token: null, state: "exists" })).toBe("bad");
    const { POST } = await import("@/app/api/google-calendar/webhook/route");
    const hit = (h: Record<string, string>) => POST(new Request("https://palace.test/api/google-calendar/webhook", { method: "POST", headers: h }));
    expect((await hit({})).status).toBe(401);
    expect((await hit({ "x-goog-channel-id": c.channelId!, "x-goog-channel-token": "nope", "x-goog-resource-state": "exists" })).status).toBe(401);
    afterQueue.length = 0;
    expect((await hit({ "x-goog-channel-id": c.channelId!, "x-goog-channel-token": c.channelToken!, "x-goog-resource-state": "sync" })).status).toBe(200);
    expect(afterQueue).toHaveLength(0);
    expect((await hit({ "x-goog-channel-id": c.channelId!, "x-goog-channel-token": c.channelToken!, "x-goog-resource-state": "exists" })).status).toBe(200);
    expect(afterQueue).toHaveLength(1);
    afterQueue.length = 0;
  });

  it("the daily job renews the notification channel before it expires", async () => {
    const { eq } = await import("drizzle-orm");
    const c = await conn();
    const old = c.channelId;
    await db.update(schema.calendarConnections).set({ channelExpiresAt: new Date(NOW.getTime() + 20 * 3600_000) }).where(eq(schema.calendarConnections.id, c.id));
    const watches = g.calls.watch;
    await sync.dailyCalendarJob(NOW);
    expect(g.calls.watch).toBe(watches + 1);
    expect((await conn()).channelId).not.toBe(old);
    expect(g.stopped).toContain(old);
  });

  it("visitors cannot use any of it; only admins can share, and only with admins", async () => {
    const calAct = await import("@/app/actions/calendar");
    asUser("Vic");
    await expect(calAct.syncCalendarNow()).rejects.toThrow("Forbidden");
    await expect(calAct.disconnectGoogleCalendar()).rejects.toThrow("Forbidden");
    await expect(calAct.shareGoogleCalendar(null, fd({ email: "ada@example.com" }))).rejects.toThrow("Forbidden");
    await expect(calAct.setCalendarChores(null, fd({ includeChores: "on" }))).rejects.toThrow("Forbidden");
    const connect = await import("@/app/api/google-calendar/connect/route");
    expect((await connect.GET()).status).toBe(404);
    const cb = await import("@/app/api/google-calendar/callback/route");
    expect((await cb.GET({ nextUrl: new URL("https://palace.test/api/google-calendar/callback?code=x&state=y"), cookies: { get: () => undefined } } as never)).status).toBe(404);
    asUser("Ada");
    expect(await calAct.shareGoogleCalendar(null, fd({ email: "vic@example.com" }))).toMatchObject({ error: expect.stringContaining("admin") });
    expect(g.shared).toHaveLength(0);
    expect(await calAct.shareGoogleCalendar(null, fd({ email: "bo@example.com" }))).toMatchObject({ ok: true });
    expect(g.shared).toEqual(["bo@example.com"]);
    expect((await conn()).sharedWith).toEqual(["bo@example.com"]);
    expect((await connect.GET()).status).toBe(307); // admin goes on to Google (or back with a message when unconfigured)
    asUser("Ada");
    const r = await calAct.syncCalendarNow();
    expect(r?.ok).toBe(true);
    asUser(null);
  });

  it("chores can be turned off: their Google events are removed", async () => {
    const calAct = await import("@/app/actions/calendar");
    asUser("Ada");
    expect(g.ofType("chore").length).toBeGreaterThan(0);
    const res = await calAct.setCalendarChores(null, fd({}));
    expect(res?.ok).toBe(true);
    expect(g.ofType("chore")).toHaveLength(0);
    asUser(null);
  });

  it("connect callback: rejects a wrong state, missing refresh token and missing scope; stores nothing then", async () => {
    const { completeCalendarConnect } = await import("@/lib/gcal-connect");
    const { SCOPE_APP_CREATED } = sync;
    const base = { userId: ids.Ada, code: "c", state: "s", expectedState: "s", verifier: "v" };
    const deps = (over: Partial<{ refreshToken: string | null; scopes: string[] }> = {}) => ({ exchange: async () => ({ refreshToken: "rt-new", scopes: [SCOPE_APP_CREATED, "openid"], email: "ada@gmail.example", ...over }) });
    expect(await completeCalendarConnect({ ...base, state: "other" }, deps())).toEqual({ ok: false, reason: "bad_state" });
    expect(await completeCalendarConnect({ ...base, verifier: null }, deps())).toEqual({ ok: false, reason: "bad_state" });
    expect(await completeCalendarConnect(base, deps({ refreshToken: null }))).toEqual({ ok: false, reason: "no_refresh" });
    expect(await completeCalendarConnect(base, deps({ scopes: ["openid"] }))).toEqual({ ok: false, reason: "scope" });
    expect(await completeCalendarConnect(base, { exchange: async () => { throw new Error("nope"); } })).toEqual({ ok: false, reason: "exchange_failed" });
    expect(sync.decryptToken((await conn()).refreshTokenEnc)).toBe("1//super-secret-refresh-token"); // unchanged by the failures
    // the connect URL asks for the narrow scope, offline access and a fresh consent
    const { connectUrl, CONNECT_SCOPES } = await import("@/lib/gcal-connect");
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    const u = connectUrl("st", "ver-ver-ver-ver-ver-ver-ver-ver-ver-ver-ver-ver-ver-");
    expect(u.searchParams.get("scope")).toBe(CONNECT_SCOPES.join(" "));
    expect(u.searchParams.get("scope")).toContain("calendar.app.created");
    expect(u.searchParams.get("scope")).not.toContain("auth/calendar.events");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("redirect_uri")).toBe("https://palace.test/api/google-calendar/callback");
  });

  it("admins-only events never reach a visitor (home, events list, event page, palace calendar, personal feed)", async () => {
    const { eq } = await import("drizzle-orm");
    const SECRET = "SENTINEL-ADMINS-ONLY-EVENT-91";
    const start = new Date(NOW.getTime() + 3 * 86400_000);
    const [ev] = await db.insert(schema.events).values({ title: SECRET, kind: "other", startAt: start, endAt: new Date(start.getTime() + 3600_000), visibility: "admins_only", status: "confirmed", description: SECRET }).returning();
    const portal = await import("@/lib/portal-data");
    const viewer = { id: ids.Vic, role: "visitor" as const, name: "Vic Visitor" };
    const dump = JSON.stringify([
      await portal.loadHome(viewer, NOW),
      await portal.loadGuestEvents(viewer, NOW),
      await portal.loadGuestEvent(viewer, ev.id, null, NOW),
    ]);
    expect(dump).not.toContain("SENTINEL-ADMINS-ONLY");
    const { loadPalaceInput } = await import("@/lib/palace-data");
    const pi = await loadPalaceInput({ from: new Date(NOW.getTime() - 5 * 86400_000), to: new Date(NOW.getTime() + 60 * 86400_000) });
    expect(JSON.stringify(pi.input.events)).toContain("SENTINEL"); // the raw input has it (admins use it) ...
    const { buildPalaceItems } = await import("@/lib/palace");
    expect(JSON.stringify(buildPalaceItems({ ...pi.input, hrefs: {} } as never))).not.toContain("SENTINEL-ADMINS-ONLY"); // ... the shared builder drops it
    const { buildPersonalFeed } = await import("@/lib/personal-feed");
    const { loadHouse } = await import("@/lib/data");
    const feed = buildPersonalFeed({ id: ids.Vic, calendarIncludePublicEvents: true }, await loadHouse(), [], NOW);
    expect(JSON.stringify(feed)).not.toContain("SENTINEL-ADMINS-ONLY");
    // and it is in the admins' Google calendar
    expect((await sync.buildDesired(NOW, false)).get(keyFor.event(ev.id, start))?.payload.title).toBe(SECRET);
    await db.delete(schema.events).where(eq(schema.events.id, ev.id));
  });

  it("disconnect revokes access, deletes the saved token and the links", async () => {
    const calAct = await import("@/app/actions/calendar");
    asUser("Ada");
    const res = await calAct.disconnectGoogleCalendar();
    expect(res?.ok).toBe(true);
    expect(g.revoked).toBe(true);
    expect(await sync.getConnection()).toBeNull();
    expect(await db.select().from(schema.calendarEventLinks)).toHaveLength(0);
    expect(await db.select().from(schema.calendarConnections)).toHaveLength(0);
    // with nothing connected, app changes cost nothing and the daily job is a no-op
    expect(await sync.enqueueCalendarSync("x")).toBe(false);
    expect(await sync.dailyCalendarJob(NOW)).toBeNull();
    expect((await run()).skipped).toBe("not_connected");
    asUser(null);
  });
});
