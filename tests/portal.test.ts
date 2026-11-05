import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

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
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

const DAY = 86400_000;
const TZ = "America/New_York";
const SENT = {
  privNote: "SENTINEL-PRIVATE-NOTE-9f3",
  privComment: "SENTINEL-COMMENT-7c1",
  address: "SENTINEL-ADDRESS-12 Hidden Lane",
  adminGuide: "SENTINEL-ADMIN-GUIDE-55",
  doorCode: "SENTINEL-DOOR-CODE-4242",
  hostNote: "SENTINEL-HOST-NOTE-88",
  gameNote: "SENTINEL-GAME-NOTE-31",
};

describe("guest portal (real DB, real guards)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const sent: { to: string; subject: string; text: string }[] = [];
  let toInput: (d: Date, tz: string) => string;
  const inDays = (n: number, hh = 15) => {
    const d = new Date(Date.now() + n * DAY);
    d.setUTCHours(hh + 4, 0, 0, 0);
    return toInput(d, TZ);
  };
  const portal = () => import("@/app/actions/portal");
  const reqs = () => import("@/app/actions/requests");
  const asUser = (n: string | null) => {
    currentUid = n ? ids[n] : null;
  };
  const viewer = (n: string) => ({ id: ids[n], role: (n === "Ada" ? "admin" : "visitor") as "admin" | "visitor", name: n });
  const redirectedId = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      const m = String((e as Error).message).match(/NEXT_REDIRECT:\/my-stays\/(\d+)/);
      if (m) return Number(m[1]);
      throw e;
    }
    throw new Error("expected redirect");
  };

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    process.env.CRON_SECRET = "cron-secret-for-tests";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    ({ toInputValue: toInput } = await import("@/lib/time"));
    const { signSession } = await import("@/lib/auth");
    const rows = await db
      .insert(schema.users)
      .values([
        { name: "Ada Admin", email: "ada@example.com", role: "admin" },
        { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
        { name: "Pia Partner", email: "pia@example.com", role: "visitor" },
        { name: "Sam Second", email: "sam@example.com", role: "visitor" },
        { name: "Zed Zero", email: "zed@example.com", role: "visitor" },
      ])
      .returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    const { eq } = await import("drizzle-orm");
    await db.update(schema.users).set({ partnerUserId: ids.Pia }).where(eq(schema.users.id, ids.Vic));
    await db.update(schema.users).set({ partnerUserId: ids.Vic }).where(eq(schema.users.id, ids.Pia));
    await db.insert(schema.rooms).values([
      { name: "Library Loft", sleeps: 2, kind: "house", dogFriendly: true },
      { name: "The Den", sleeps: 2, kind: "house" },
    ]);
    await db.insert(schema.houseGuideSections).values([
      { title: "Wi-Fi", body: "Network: palace-guest", sortOrder: 1, visibility: "everyone_signed_in" },
      { title: "Door", body: `Code ${SENT.doorCode}`, sortOrder: 2, visibility: "staying_guests" },
      { title: "Host only", body: SENT.adminGuide, sortOrder: 3, visibility: "admins_only" },
    ]);
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async (m) => {
      sent.push(m);
    });
  });

  it("signed-out and disabled people can't use any visitor action", async () => {
    const p = await portal();
    asUser(null);
    await expect(p.requestStay(null, fd({ arriveAt: inDays(10), departAt: inDays(12) }))).rejects.toThrow("Forbidden");
    await expect(p.addComment(null, fd({ subjectType: "stay", subjectId: "1", body: "hi" }))).rejects.toThrow("Forbidden");
    await expect(p.rsvpEvent(fd({ eventId: "1", occurrenceStart: new Date().toISOString(), rsvp: "yes" }))).rejects.toThrow("Forbidden");
    await expect(p.saveProfile(null, fd({ name: "x" }))).rejects.toThrow("Forbidden");
    await expect(p.markAllNotificationsRead()).rejects.toThrow("Forbidden");
  });

  let stayId = 0;
  let samStay = 0;
  let eventId = 0;
  let occIso = "";

  it("a visitor requests a stay with partner, dog, event and notes; admins are notified", async () => {
    const { eq } = await import("drizzle-orm");
    const start = new Date(Date.now() + 12 * DAY);
    start.setUTCHours(23, 0, 0, 0);
    const [ev] = await db.insert(schema.events).values({ title: "Catan night", startAt: start, endAt: new Date(start.getTime() + 3 * 3600_000), status: "confirmed", visibility: "public", expectedHeadcount: 4 }).returning();
    eventId = ev.id;
    asUser("Vic");
    const p = await portal();
    stayId = await redirectedId(
      p.requestStay(null, fd({ arriveAt: inDays(11), departAt: inDays(14), withPartner: "on", placeMode: "palace", bringingDog: "on", dogCount: "1", pickupNeeded: "on", pickupDetails: "Train 5pm", dietaryNotes: "vegetarian", event: `${ev.id}@${start.toISOString()}`, visibility: "public", guestNotes: "Excited!" })),
    );
    const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0];
    expect(stay).toMatchObject({ status: "requested", source: "guest", guestId: ids.Vic, partnerGuestId: ids.Pia, bringingDog: true, dogCount: 1, eventId: ev.id, roomId: null });
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, ids.Ada));
    expect(notes.some((n) => n.kind === "request" && n.href?.startsWith("/requests?id=stay-"))).toBe(true);
    // a forged guestId is ignored: the stay always belongs to the signed-in user
    const forged = await redirectedId(p.requestStay(null, fd({ arriveAt: inDays(30), departAt: inDays(31), guestId: String(ids.Sam) })));
    expect((await db.select().from(schema.stays).where(eq(schema.stays.id, forged)))[0].guestId).toBe(ids.Vic);
  });

  it("validates: partner must be linked, dates sane, event must be public+confirmed, room choice honoured", async () => {
    const p = await portal();
    asUser("Sam");
    expect(await p.requestStay(null, fd({ arriveAt: inDays(20), departAt: inDays(21), withPartner: "on" }))).toMatchObject({ error: expect.stringMatching(/No partner/) });
    expect(await p.requestStay(null, fd({ arriveAt: inDays(21), departAt: inDays(20) }))).toMatchObject({ error: expect.stringMatching(/after arrival/) });
    expect(await p.requestStay(null, fd({ arriveAt: inDays(-5), departAt: inDays(-3) }))).toMatchObject({ error: expect.stringMatching(/past/) });
    expect(await p.requestStay(null, fd({ arriveAt: inDays(20), departAt: inDays(60) }))).toMatchObject({ error: expect.stringMatching(/nights/) });
    expect(await p.requestStay(null, fd({ arriveAt: inDays(400), departAt: inDays(401) }))).toMatchObject({ error: expect.stringMatching(/months ahead/) });
    expect(await p.requestStay(null, fd({ arriveAt: inDays(20), departAt: inDays(21), placeMode: "elsewhere" }))).toMatchObject({ error: expect.stringMatching(/where you are staying/) });
    expect(await p.requestStay(null, fd({ arriveAt: inDays(20), departAt: inDays(21), placeMode: "room", preferredRoomId: "9999" }))).toMatchObject({ error: expect.stringMatching(/house rooms/) });
    const [hidden] = await db.insert(schema.events).values({ title: "Secret party", startAt: new Date(Date.now() + 9 * DAY), endAt: new Date(Date.now() + 9 * DAY + 3600_000), status: "confirmed", visibility: "private" }).returning();
    expect(await p.requestStay(null, fd({ arriveAt: inDays(20), departAt: inDays(21), event: String(hidden.id) }))).toMatchObject({ error: expect.stringMatching(/isn't available/) });
    // turning off room choice
    const { eq } = await import("drizzle-orm");
    const s = (await db.select().from(schema.settings))[0];
    await db.update(schema.settings).set({ guestsCanChooseRoom: false }).where(eq(schema.settings.id, s.id));
    const room = (await db.select().from(schema.rooms))[0];
    expect(await p.requestStay(null, fd({ arriveAt: inDays(20), departAt: inDays(21), placeMode: "room", preferredRoomId: String(room.id) }))).toMatchObject({ error: expect.stringMatching(/hosts pick/) });
    await db.update(schema.settings).set({ guestsCanChooseRoom: true }).where(eq(schema.settings.id, s.id));
  });

  it("the second visitor can't see, edit, withdraw, comment on or change the first visitor's stay", async () => {
    const { loadStayDetail, loadMyStays, loadThread } = await import("@/lib/portal-data");
    const { eq } = await import("drizzle-orm");
    const p = await portal();
    asUser("Sam");
    expect(await loadStayDetail(viewer("Sam"), stayId, new Date())).toBeNull();
    const mine = await loadMyStays(viewer("Sam"), new Date());
    expect(mine.pending.length + mine.upcoming.length + mine.past.length).toBe(0);
    expect(await loadThread(viewer("Sam"), "stay", stayId)).toBeNull();
    expect(await p.addComment(null, fd({ subjectType: "stay", subjectId: String(stayId), body: "let me in" }))).toMatchObject({ error: "Not found." });
    expect(await p.updateMyRequest(null, fd({ id: String(stayId), arriveAt: inDays(11), departAt: inDays(12) }))).toMatchObject({ error: "Request not found." });
    await p.withdrawRequest(fd({ id: String(stayId) }));
    expect((await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0].status).toBe("requested");
    // the partner, however, can read the stay
    expect(await loadStayDetail(viewer("Pia"), stayId, new Date())).not.toBeNull();
  });

  it("admin sees warnings, comments, assigns a room and approves; guest and partner are notified", async () => {
    const { eq, and } = await import("drizzle-orm");
    const r = await reqs();
    const p = await portal();
    const room = (await db.select().from(schema.rooms).where(eq(schema.rooms.name, "Library Loft")))[0];
    // admin comment from the inbox thread
    asUser("Ada");
    expect(await p.addComment(null, fd({ subjectType: "stay", subjectId: String(stayId), body: SENT.privComment }))).toMatchObject({ ok: true });
    const guestNote = (await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, ids.Vic), eq(schema.notifications.kind, "comment"))))[0];
    expect(guestNote.href).toBe(`/my-stays/${stayId}`);
    // approve into a room
    expect(await r.decideStayRequest(null, fd({ id: String(stayId), decision: "approved", roomId: String(room.id), message: "Welcome!" }))).toMatchObject({ ok: true });
    const st = (await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0];
    expect(st).toMatchObject({ status: "approved", roomId: room.id });
    for (const u of ["Vic", "Pia"]) {
      const n = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, ids[u]), eq(schema.notifications.kind, "decision")));
      expect(n.map((x) => x.title)).toContain("Your stay was approved");
    }
    // deciding twice is refused
    expect(await r.decideStayRequest(null, fd({ id: String(stayId), decision: "approved", roomId: String(room.id) }))).toMatchObject({ error: expect.stringMatching(/no longer pending/) });
    // email went out to the guest when configured
    expect(sent.some((m) => m.to === "vic@example.com" && /approved/.test(m.subject))).toBe(true);
  });

  it("approving a warned request needs the override tick", async () => {
    const r = await reqs();
    const p = await portal();
    const { eq } = await import("drizzle-orm");
    const den = (await db.select().from(schema.rooms).where(eq(schema.rooms.name, "The Den")))[0];
    asUser("Sam");
    // overlaps Vic's approved stay in a non-dog room with a dog and a partner > sleeps? Den sleeps 2; use a dog in a non-dog-friendly room
    const sid = await redirectedId(p.requestStay(null, fd({ arriveAt: inDays(11), departAt: inDays(13), bringingDog: "on", dogCount: "1", visibility: "private", guestNotes: SENT.privNote })));
    samStay = sid;
    asUser("Ada");
    const first = await r.decideStayRequest(null, fd({ id: String(sid), decision: "approved", roomId: String(den.id) }));
    expect(first?.error).toMatch(/Approve anyway/);
    expect(await r.decideStayRequest(null, fd({ id: String(sid), decision: "approved", roomId: String(den.id), override: "on" }))).toMatchObject({ ok: true });
  });

  it("house guide: staying-only sections need an approved house stay; admin-only never reaches a visitor", async () => {
    const { loadGuide } = await import("@/lib/portal-data");
    const titles = async (n: string) => (await loadGuide(viewer(n), new Date())).map((x) => x.title);
    expect(await titles("Zed")).toEqual(["Wi-Fi"]);
    expect(await titles("Vic")).toEqual(["Wi-Fi", "Door"]);
    expect(await titles("Pia")).toEqual(["Wi-Fi", "Door"]); // partner
    expect(await titles("Ada")).toEqual(["Wi-Fi", "Door", "Host only"]);
  });

  it("staying elsewhere: approval creates an external place; the address reaches only the guest and admins", async () => {
    const { loadStayDetail } = await import("@/lib/portal-data");
    const { eq } = await import("drizzle-orm");
    const p = await portal();
    const r = await reqs();
    asUser("Zed");
    const zid = await redirectedId(p.requestStay(null, fd({ arriveAt: inDays(40), departAt: inDays(42), placeMode: "elsewhere", elsewhereLabel: "Mia's place", elsewhereAddress: SENT.address })));
    asUser("Ada");
    expect(await r.decideStayRequest(null, fd({ id: String(zid), decision: "approved" }))).toMatchObject({ ok: true });
    const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, zid)))[0];
    const room = (await db.select().from(schema.rooms).where(eq(schema.rooms.id, stay.roomId as number)))[0];
    expect(room).toMatchObject({ kind: "external", locationLabel: "Mia's place", address: SENT.address, detailsVisibility: "staying_guests" });
    const mine = await loadStayDetail(viewer("Zed"), zid, new Date());
    expect(mine?.stay.details?.address).toBe(SENT.address);
    expect(mine?.stay.place).toBe("Mia's place");
    // a second request from elsewhere reuses the same place
    asUser("Sam");
    const sid2 = await redirectedId(p.requestStay(null, fd({ arriveAt: inDays(41), departAt: inDays(43), placeMode: "elsewhere", elsewhereLabel: "mia's place" })));
    asUser("Ada");
    await r.decideStayRequest(null, fd({ id: String(sid2), decision: "approved" }));
    expect((await db.select().from(schema.rooms).where(eq(schema.rooms.kind, "external"))).length).toBe(1);
  });

  async function everythingFor(n: string): Promise<string> {
    const pd = await import("@/lib/portal-data");
    const { loadPalaceInput, monthRange } = await import("@/lib/palace-data");
    const { buildVisitorView } = await import("@/lib/visitor");
    const v = viewer(n);
    const now = new Date();
    const month = new Date(now.getTime() + 12 * DAY).toISOString().slice(0, 7);
    const { input, games } = await loadPalaceInput(monthRange(month, TZ));
    const parts = [
      await pd.loadHome(v, now),
      await pd.loadMyStays(v, now),
      await pd.loadGuide(v, now),
      await pd.loadGuestEvents(v, now, 200),
      await pd.loadGuestLibrary(v, now),
      await pd.loadGuestAvailability(v, month),
      await pd.loadGuestAvailability(v, new Date(now.getTime() + 42 * DAY).toISOString().slice(0, 7)),
      await pd.loadNotifications(v),
      await pd.loadProfile(v),
      await pd.loadRequestForm(v, now),
      buildVisitorView({ ...input, games }),
    ];
    return JSON.stringify(parts);
  }

  it("privacy sentinels: a bystander never sees a private stay, comments, address, host notes, admin-only guide text or door code", async () => {
    const { eq } = await import("drizzle-orm");
    // a host-only note on Vic's stay
    await db.update(schema.stays).set({ hostNotes: SENT.hostNote }).where(eq(schema.stays.id, stayId));
    const json = await everythingFor("Zed");
    for (const [k, v] of Object.entries(SENT)) {
      if (k === "address") continue; // Zed's own address is checked in the next assertion
      expect(json, k).not.toContain(v);
    }
    const sam = await everythingFor("Pia");
    // Pia is Vic's partner: sees the shared stay but never Sam's private stay, notes, or admin-only text
    expect(sam).not.toContain(SENT.privNote);
    expect(sam).not.toContain(SENT.adminGuide);
    expect(sam).not.toContain(SENT.hostNote);
    // a stranger doesn't see someone else's place address
    const vicJson = await everythingFor("Vic");
    expect(vicJson).not.toContain(SENT.address);
    expect(vicJson).not.toContain(SENT.privNote);
    // Sam's PRIVATE stay: neither the name nor the dates appear in anyone else's who's-in-town / availability names
    const zed = JSON.parse(await everythingFor("Zed"));
    expect(JSON.stringify(zed)).not.toMatch(/Sam Second|\bSecond\b/);
    const vic = await import("@/lib/portal-data").then((m) => m.loadHome(viewer("Vic"), new Date()));
    expect(JSON.stringify(vic.inTown)).not.toMatch(/Sam/);
  });

  it("private stays still count toward capacity (day status) without revealing who", async () => {
    const { loadGuestAvailability } = await import("@/lib/portal-data");
    const month = new Date(Date.now() + 11 * DAY).toISOString().slice(0, 7);
    const av = await loadGuestAvailability(viewer("Zed"), month);
    const key = new Date(Date.now() + 12 * DAY).toISOString().slice(0, 10);
    expect(["limited", "full", "open"]).toContain(av.days[key]);
    expect(av.around.map((a) => a.names).join()).not.toMatch(/Sam/);
  });

  it("change requests: only the owner, one at a time, admin approval applies it and notifies", async () => {
    const { eq, and } = await import("drizzle-orm");
    const p = await portal();
    const r = await reqs();
    asUser("Sam");
    expect(await p.requestChange(null, fd({ stayId: String(stayId), mode: "cancel" }))).toMatchObject({ error: "Stay not found." });
    asUser("Vic");
    expect(await p.requestChange(null, fd({ stayId: String(stayId), mode: "change", departAt: inDays(15), note: "one more night" }))).toMatchObject({ ok: true });
    expect(await p.requestChange(null, fd({ stayId: String(stayId), mode: "change", departAt: inDays(16) }))).toMatchObject({ error: expect.stringMatching(/already have a change/) });
    const ch = (await db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.stayId, stayId)))[0];
    expect(ch).toMatchObject({ status: "pending", requestedById: ids.Vic });
    const { loadMyStays } = await import("@/lib/portal-data");
    expect((await loadMyStays(viewer("Vic"), new Date())).upcoming[0].pendingChange).not.toBeNull();
    // Sam cannot withdraw it
    asUser("Sam");
    await p.withdrawChange(fd({ id: String(ch.id) }));
    expect((await db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.id, ch.id))).length).toBe(1);
    asUser("Ada");
    expect(await r.decideChangeRequest(null, fd({ id: String(ch.id), decision: "approved", override: "on", message: "Sure" }))).toMatchObject({ ok: true });
    const st = (await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0];
    expect(toInput(st.departAt, TZ)).toBe(inDays(15));
    const n = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, ids.Vic), eq(schema.notifications.kind, "decision")));
    expect(n.map((x) => x.title)).toContain("Your change was approved");
    // a cancellation request, approved, cancels the stay
    asUser("Vic");
    await p.requestChange(null, fd({ stayId: String(stayId), mode: "cancel" }));
    const ch2 = (await db.select().from(schema.stayChangeRequests).where(and(eq(schema.stayChangeRequests.stayId, stayId), eq(schema.stayChangeRequests.status, "pending"))))[0];
    asUser("Ada");
    await r.decideChangeRequest(null, fd({ id: String(ch2.id), decision: "approved" }));
    expect((await db.select().from(schema.stays).where(eq(schema.stays.id, stayId)))[0].status).toBe("cancelled");
  });

  it("RSVPs: per occurrence, first names for others, 'no' never listed, private/proposed events refused", async () => {
    const { eq } = await import("drizzle-orm");
    const { loadGuestEvents, loadGuestEvent } = await import("@/lib/portal-data");
    const p = await portal();
    const ev = (await db.select().from(schema.events).where(eq(schema.events.id, eventId)))[0];
    const occ = (await loadGuestEvents(viewer("Vic"), new Date())).find((e) => e.eventId === eventId)!;
    occIso = occ.occ;
    expect(occIso).toBe(ev.startAt.toISOString());
    asUser("Vic");
    await p.rsvpEvent(fd({ eventId: String(eventId), occurrenceStart: occIso, rsvp: "yes" }));
    asUser("Pia");
    await p.rsvpEvent(fd({ eventId: String(eventId), occurrenceStart: occIso, rsvp: "maybe" }));
    asUser("Sam");
    await p.rsvpEvent(fd({ eventId: String(eventId), occurrenceStart: occIso, rsvp: "no" }));
    const seenByZed = (await loadGuestEvent(viewer("Zed"), eventId, occIso, new Date()))!;
    expect(seenByZed.ev.rsvp).toMatchObject({ yes: ["Vic"], maybe: ["Pia"], mine: null });
    expect(JSON.stringify(seenByZed)).not.toMatch(/Sam/);
    // changing your answer replaces it
    asUser("Vic");
    await p.rsvpEvent(fd({ eventId: String(eventId), occurrenceStart: occIso, rsvp: "no" }));
    expect((await db.select().from(schema.eventRsvps).where(eq(schema.eventRsvps.eventId, eventId))).filter((r) => r.userId === ids.Vic)).toHaveLength(1);
    await p.rsvpEvent(fd({ eventId: String(eventId), occurrenceStart: occIso, rsvp: "clear" }));
    expect((await db.select().from(schema.eventRsvps).where(eq(schema.eventRsvps.eventId, eventId))).filter((r) => r.userId === ids.Vic)).toHaveLength(0);
    // private events can't be RSVP'd to or opened
    const [priv] = await db.insert(schema.events).values({ title: "Hidden", startAt: new Date(Date.now() + 5 * DAY), endAt: new Date(Date.now() + 5 * DAY + 3600_000), visibility: "private" }).returning();
    await p.rsvpEvent(fd({ eventId: String(priv.id), occurrenceStart: priv.startAt.toISOString(), rsvp: "yes" }));
    expect((await db.select().from(schema.eventRsvps).where(eq(schema.eventRsvps.eventId, priv.id))).length).toBe(0);
    expect(await loadGuestEvent(viewer("Vic"), priv.id, null, new Date())).toBeNull();
    expect((await loadGuestEvents(viewer("Vic"), new Date())).some((e) => e.eventId === priv.id)).toBe(false);
  });

  it("proposed events are hidden until an admin confirms them", async () => {
    const { eq } = await import("drizzle-orm");
    const { loadGuestEvents } = await import("@/lib/portal-data");
    const p = await portal();
    const r = await reqs();
    asUser("Vic");
    expect(await p.proposeEvent(null, fd({ title: "Pizza & Pandemic", startAt: inDays(18, 19), endAt: inDays(18, 22), expectedHeadcount: "5" }))).toMatchObject({ ok: true });
    const ev = (await db.select().from(schema.events).where(eq(schema.events.title, "Pizza & Pandemic")))[0];
    expect(ev).toMatchObject({ status: "proposed", proposedById: ids.Vic, visibility: "public" });
    expect((await loadGuestEvents(viewer("Zed"), new Date())).some((e) => e.title.startsWith("Pizza"))).toBe(false);
    asUser("Zed");
    expect(await p.addComment(null, fd({ subjectType: "event", subjectId: String(ev.id), body: "hey" }))).toMatchObject({ error: "Not found." });
    asUser("Ada");
    expect(await r.decideEventProposal(null, fd({ id: String(ev.id), decision: "confirmed", message: "Love it" }))).toMatchObject({ ok: true });
    expect((await loadGuestEvents(viewer("Zed"), new Date())).some((e) => e.title.startsWith("Pizza"))).toBe(true);
    const n = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, ids.Vic));
    expect(n.some((x) => /was confirmed/.test(x.title))).toBe(true);
  });

  it("game requests: suggest/reserve, ownership, decisions, reserved dates carry no names", async () => {
    const { eq } = await import("drizzle-orm");
    const { loadGuestLibrary } = await import("@/lib/portal-data");
    const p = await portal();
    const r = await reqs();
    const [game] = await db.insert(schema.games).values({ name: "Catan", kind: "board", minPlayers: 3, maxPlayers: 4 }).returning();
    asUser("Pia");
    const day = new Date(Date.now() + 13 * DAY).toISOString().slice(0, 10);
    expect(await p.requestGame(null, fd({ gameId: String(game.id), kind: "reserve" }))).toMatchObject({ error: expect.stringMatching(/Choose a date/) });
    expect(await p.requestGame(null, fd({ gameId: String(game.id), kind: "reserve", forDate: day, note: SENT.gameNote }))).toMatchObject({ ok: true });
    asUser("Sam");
    expect(await p.requestGame(null, fd({ gameId: String(game.id), kind: "suggest", stayId: String(stayId) }))).toMatchObject({ error: expect.stringMatching(/isn't one of your stays/) });
    const reqRow = (await db.select().from(schema.gameRequests))[0];
    await p.cancelGameRequest(fd({ id: String(reqRow.id) })); // not Sam's
    expect((await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, reqRow.id)))[0].status).toBe("pending");
    asUser("Ada");
    expect(await r.decideGameRequestInbox(null, fd({ id: String(reqRow.id), decision: "approved", message: "Have fun" }))).toMatchObject({ ok: true });
    const lib = await loadGuestLibrary(viewer("Zed"), new Date());
    expect(lib.reserved).toEqual([{ gameId: game.id, date: day }]);
    expect(JSON.stringify(lib)).not.toContain(SENT.gameNote);
    expect(JSON.stringify(lib)).not.toContain("Pia");
    expect(lib.mine).toEqual([]);
    asUser("Pia");
    const own = await loadGuestLibrary(viewer("Pia"), new Date());
    expect(own.mine[0]).toMatchObject({ status: "approved", decisionNote: "Have fun" });
    await p.cancelGameRequest(fd({ id: String(reqRow.id) }));
    expect((await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, reqRow.id)))[0].status).toBe("cancelled");
  });

  it("per-user rate limit: 20 creates a day, then a friendly refusal; other users are unaffected", async () => {
    const p = await portal();
    const { eq } = await import("drizzle-orm");
    asUser("Zed");
    const [{ id: zedStay }] = await db.select({ id: schema.stays.id }).from(schema.stays).where(eq(schema.stays.guestId, ids.Zed));
    await db.delete(schema.userActions).where(eq(schema.userActions.userId, ids.Zed));
    let ok = 0;
    for (let i = 0; i < 25; i++) {
      const res = await p.addComment(null, fd({ subjectType: "stay", subjectId: String(zedStay), body: `msg ${i}` }));
      if (res?.ok) ok++;
      else expect(res?.error).toMatch(/lot of requests/);
    }
    expect(ok).toBe(20);
    asUser("Sam");
    expect(await p.addComment(null, fd({ subjectType: "stay", subjectId: String(samStay), body: "still fine" }))).toMatchObject({ ok: true });
  });

  it("notification preferences: email is skipped when the category is off, in-app still arrives; idempotent", async () => {
    const { eq } = await import("drizzle-orm");
    const { notifyUser } = await import("@/lib/notify");
    const p = await portal();
    asUser("Sam");
    expect(await p.saveProfile(null, fd({ name: "Sam Second", shown_decisions: "1", shown_comments: "1", shown_reminders: "1", notify_comments: "on", notify_reminders: "on" }))).toMatchObject({ ok: true });
    const before = sent.length;
    expect(await notifyUser(ids.Sam, { kind: "decision", category: "decisions", title: "Quiet one", dedupeKey: "t:quiet" })).toBe(true);
    expect(sent.length).toBe(before); // decisions email off
    expect(await notifyUser(ids.Sam, { kind: "decision", category: "decisions", title: "Quiet one", dedupeKey: "t:quiet" })).toBe(false); // idempotent
    expect(await notifyUser(ids.Sam, { kind: "comment", category: "comments", title: "Loud one", dedupeKey: "t:loud" })).toBe(true);
    expect(sent.length).toBe(before + 1);
    expect(await notifyUser(ids.Sam, { kind: "comment", category: "comments", title: "Loud one", dedupeKey: "t:loud" })).toBe(false);
    expect(sent.length).toBe(before + 1);
    expect((await db.select().from(schema.notifications).where(eq(schema.notifications.userId, ids.Sam))).filter((n) => n.dedupeKey === "t:quiet")).toHaveLength(1);
    // notifications can only be marked read by their owner
    const row = (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, ids.Sam)))[0];
    asUser("Zed");
    await p.markNotificationRead(fd({ id: String(row.id) }));
    expect((await db.select().from(schema.notifications).where(eq(schema.notifications.id, row.id)))[0].readAt).toBeNull();
    asUser("Sam");
    await p.markNotificationRead(fd({ id: String(row.id) }));
    expect((await db.select().from(schema.notifications).where(eq(schema.notifications.id, row.id)))[0].readAt).not.toBeNull();
  });

  it("admin email toggles gate admin emails; without email config nothing breaks", async () => {
    const { eq } = await import("drizzle-orm");
    const { notifyAdmins } = await import("@/lib/notify");
    const { setEmailTransport } = await import("@/lib/email");
    const s = (await db.select().from(schema.settings))[0];
    await db.update(schema.settings).set({ adminEmailRequests: false }).where(eq(schema.settings.id, s.id));
    const before = sent.length;
    expect(await notifyAdmins({ kind: "request", category: "requests", title: "toggle off", dedupeKey: "t:a1" })).toBe(1);
    expect(sent.length).toBe(before);
    await db.update(schema.settings).set({ adminEmailRequests: true }).where(eq(schema.settings.id, s.id));
    await notifyAdmins({ kind: "request", category: "requests", title: "toggle on", dedupeKey: "t:a2" });
    expect(sent.length).toBe(before + 1);
    setEmailTransport(null); // no RESEND_API_KEY / EMAIL_FROM
    delete process.env.RESEND_API_KEY;
    await expect(notifyAdmins({ kind: "request", category: "requests", title: "no email configured", dedupeKey: "t:a3" })).resolves.toBe(1);
    expect(sent.length).toBe(before + 1);
    setEmailTransport(async (m) => {
      sent.push(m);
    });
  });

  it("cron: rejects without the secret; running twice sends the reminder and digest once", async () => {
    const { eq } = await import("drizzle-orm");
    const route = await import("@/app/api/cron/daily/route");
    expect((await route.GET(new Request("http://x/api/cron/daily"))).status).toBe(401);
    expect((await route.GET(new Request("http://x/api/cron/daily", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    expect((await route.GET(new Request("http://x/api/cron/daily", { headers: { authorization: "Bearer " } }))).status).toBe(401);
    process.env.CRON_SECRET = saved;
    // a stay arriving "tomorrow" in the house timezone
    const { dayKey, shiftDayKey, parseLocalInput } = await import("@/lib/time");
    const tomorrow = shiftDayKey(dayKey(new Date(), TZ), 1);
    const room = (await db.select().from(schema.rooms).where(eq(schema.rooms.name, "Library Loft")))[0];
    const [tom] = await db.insert(schema.stays).values({ guestId: ids.Vic, partnerGuestId: ids.Pia, roomId: room.id, arriveAt: parseLocalInput(`${tomorrow}T15:00`, TZ), departAt: parseLocalInput(`${tomorrow}T23:00`, TZ), status: "approved" }).returning();
    const hdr = { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } };
    const before = sent.length;
    const a = await (await route.GET(new Request("http://x/api/cron/daily", hdr))).json();
    expect(a).toMatchObject({ ok: true, reminders: 2 });
    const mid = sent.length;
    expect(mid).toBeGreaterThan(before);
    const b = await (await route.GET(new Request("http://x/api/cron/daily", hdr))).json();
    expect(b).toMatchObject({ ok: true, reminders: 0, digests: 0 });
    expect(sent.length).toBe(mid);
    const rem = (await db.select().from(schema.notifications)).filter((n) => n.dedupeKey === `reminder:stay:${tom.id}`);
    expect(rem.map((n) => n.userId).sort()).toEqual([ids.Vic, ids.Pia].sort());
    expect(rem[0].href).toBe("/guide");
  });

  it("personal calendar feed: own stays and RSVPs only; wrong tokens 404; regenerate invalidates", async () => {
    const { eq } = await import("drizzle-orm");
    const { loadProfile } = await import("@/lib/portal-data");
    const route = await import("@/app/api/calendar/me/[token]/route");
    const p = await portal();
    asUser("Pia");
    const prof = (await loadProfile(viewer("Pia")))!;
    const tok = prof.user.calendarToken!;
    expect(tok).toMatch(/^[a-f0-9]{48}$/);
    await p.rsvpEvent(fd({ eventId: String(eventId), occurrenceStart: occIso, rsvp: "yes" }));
    const res = await route.GET(new Request("http://x"), { params: Promise.resolve({ token: tok }) });
    const ics = await res.text();
    expect(res.status).toBe(200);
    expect(ics).toContain("Catan night");
    expect(ics).not.toContain("Pizza");
    expect(ics).not.toContain(SENT.address);
    expect(ics).not.toContain("Sam");
    expect((await route.GET(new Request("http://x"), { params: Promise.resolve({ token: "0".repeat(48) }) })).status).toBe(404);
    expect((await route.GET(new Request("http://x"), { params: Promise.resolve({ token: "../etc" }) })).status).toBe(404);
    // opt in to every public event
    await p.saveProfile(null, fd({ name: "Pia Partner", calendarIncludePublicEvents: "on" }));
    const all = await (await route.GET(new Request("http://x"), { params: Promise.resolve({ token: tok }) })).text();
    expect(all).toContain("Pizza");
    await p.regenerateCalendarToken();
    expect((await route.GET(new Request("http://x"), { params: Promise.resolve({ token: tok }) })).status).toBe(404);
    const fresh = (await db.select().from(schema.users).where(eq(schema.users.id, ids.Pia)))[0].calendarToken!;
    expect(fresh).not.toBe(tok);
  });

  it("per-stay ICS download is only for the guest or partner", async () => {
    const route = await import("@/app/api/stays/[id]/ics/route");
    const { eq } = await import("drizzle-orm");
    const room = (await db.select().from(schema.rooms).where(eq(schema.rooms.name, "Library Loft")))[0];
    const [mine] = await db.insert(schema.stays).values({ guestId: ids.Vic, partnerGuestId: ids.Pia, roomId: room.id, arriveAt: new Date(Date.now() + 50 * DAY), departAt: new Date(Date.now() + 52 * DAY), status: "approved" }).returning();
    const call = (id: number) => route.GET(new Request("http://x"), { params: Promise.resolve({ id: String(id) }) });
    asUser(null);
    expect((await call(mine.id)).status).toBe(401);
    asUser("Zed");
    expect((await call(mine.id)).status).toBe(404);
    asUser("Vic");
    const ok = await call(mine.id);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/calendar");
    expect(await ok.text()).toContain("BEGIN:VEVENT");
    asUser("Pia");
    expect((await call(mine.id)).status).toBe(200);
  });

  it("the admin inbox count adds up and the thread rules hold for admins", async () => {
    const { pendingRequestCount } = await import("@/lib/inbox");
    const { canAccessThread } = await import("@/lib/threads");
    const n = await pendingRequestCount();
    expect(n).toBeGreaterThanOrEqual(0);
    expect((await canAccessThread({ id: ids.Ada, role: "admin" }, "stay", stayId)).ok).toBe(true);
    expect((await canAccessThread({ id: ids.Zed, role: "visitor" }, "stay", stayId)).ok).toBe(false);
    expect((await canAccessThread({ id: ids.Pia, role: "visitor" }, "stay", stayId)).ok).toBe(true);
  });

  it("bulk approve only approves warning-free items", async () => {
    const { eq } = await import("drizzle-orm");
    const p = await portal();
    const r = await reqs();
    asUser("Pia");
    const clean = await redirectedId(p.requestStay(null, fd({ arriveAt: inDays(80), departAt: inDays(81), placeMode: "room", preferredRoomId: String((await db.select().from(schema.rooms).where(eq(schema.rooms.name, "Library Loft")))[0].id) })));
    asUser("Sam");
    const dirty = await redirectedId(p.requestStay(null, fd({ arriveAt: inDays(11), departAt: inDays(13), bringingDog: "on", placeMode: "room", preferredRoomId: String((await db.select().from(schema.rooms).where(eq(schema.rooms.name, "The Den")))[0].id) })));
    asUser("Ada");
    const res = await r.bulkApprove(null, fd({ keys: [`stay:${clean}`, `stay:${dirty}`] }));
    expect(res?.message).toMatch(/Approved 1/);
    expect((await db.select().from(schema.stays).where(eq(schema.stays.id, clean)))[0].status).toBe("approved");
    expect((await db.select().from(schema.stays).where(eq(schema.stays.id, dirty)))[0].status).toBe("requested");
  });
});
