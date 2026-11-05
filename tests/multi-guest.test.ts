import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { generateCleaningTasks } from "@/lib/rules/cleaning";
import { compactNames, guestNamesOf, guestRowsOf, guestUserIds, hasGuest, joinNames, normalizeGuests, partyOf } from "@/lib/stay-guests";
import { buildPalaceItems } from "@/lib/palace";
import { headcountForDay } from "@/lib/meals";
import { favoriteTargets, type GuestStay } from "@/lib/groceries";
import { dayStatus } from "@/lib/availability";
import { publicStaysBetween } from "@/lib/portal";
import { canSeeGuideSection } from "@/lib/guide";
import { canSeeRoomDetails } from "@/lib/room-access";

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
const H = 3600_000;
const D = 24 * H;

describe("stay guest helpers", () => {
  const names = new Map([[1, { name: "Alex Kim" }], [2, { name: "Sam Lee" }], [3, { name: "Jo Park" }]]);
  const s = { id: 1, guestId: 1, partnerGuestId: null, guests: [
    { userId: 2, guestName: null, isPrimary: false, sortOrder: 1 },
    { userId: 1, guestName: null, isPrimary: true, sortOrder: 0 },
    { userId: null, guestName: "Pat (friend)", isPrimary: false, sortOrder: 2 },
  ] };
  it("lists everyone, primary first, members and name-only guests", () => {
    expect(guestUserIds(s)).toEqual([1, 2]);
    expect(partyOf(s)).toBe(3);
    expect(guestNamesOf(s, names)).toEqual(["Alex Kim", "Sam Lee", "Pat (friend)"]);
    expect(joinNames(guestNamesOf(s, names, { firstOnly: true }))).toBe("Alex, Sam & Pat");
    expect(compactNames(["Alex", "Sam", "Pat"])).toBe("Alex +2");
    expect(hasGuest(s, 2)).toBe(true);
    expect(hasGuest(s, 3)).toBe(false);
    expect(hasGuest(s, null)).toBe(false);
  });
  it("falls back to guest + partner columns when no guest rows are loaded", () => {
    expect(guestUserIds({ guestId: 5, partnerGuestId: 6 })).toEqual([5, 6]);
    expect(partyOf({ guestId: 5, partnerGuestId: null })).toBe(1);
    expect(partyOf({ guestId: 5, partnerGuestId: null, guests: [] })).toBe(1);
  });
  it("normalizes untrusted lists: de-duplicates members, trims names, drops junk", () => {
    expect(normalizeGuests([{ userId: 1 }, { userId: 1 }, { userId: -4 }, { name: "  Pat   Q " }, { name: "   " }, { userId: 2 }])).toEqual([{ userId: 1 }, { name: "Pat Q" }, { userId: 2 }]);
    expect(normalizeGuests(Array.from({ length: 60 }, (_, i) => ({ userId: i + 1 }))).length).toBe(30);
  });
});

describe("party size flows through the pure builders", () => {
  const T = new Date("2026-11-03T15:00:00Z");
  it("palace calendar label: 'Alex, Sam & Jo · Basement'; plural verbs; people count", () => {
    const items = buildPalaceItems({
      tz: "UTC",
      events: [],
      availability: [],
      reservations: [],
      stays: [{ id: 1, status: "approved", visibility: "public", arriveAt: T, departAt: new Date(T.getTime() + 2 * D), guestName: "Alex Kim", guestNames: ["Alex Kim", "Sam Lee", "Jo Park"], location: "Basement", place: "house" }],
    });
    const all = Object.values(items).flat();
    expect(all[0].label).toBe("Alex, Sam & Jo · Basement");
    expect(all[0].people).toBe(3);
    expect(all.some((i) => i.detail === "arrive")).toBe(true);
  });
  it("meals headcount counts everyone on the stay; groceries shop for every member", () => {
    const stay = { guestId: 1, partnerGuestId: null, partySize: 4, status: "approved", arriveAt: T, departAt: new Date(T.getTime() + 2 * D), inHouse: true };
    expect(headcountForDay("2026-11-04", "UTC", [stay])).toBe(6);
    const fav = (item: string) => [{ category: "food", item, notes: null }];
    const gs: GuestStay = { ...stay, guestName: "Alex", partnerName: null, guestFavorites: fav("Pie"), partnerFavorites: [], external: false, others: [{ name: "Sam", favorites: fav("Tea") }, { name: "Jo", favorites: fav("Jam") }] };
    expect(favoriteTargets("2026-11-02", "UTC", [gs], { includeNearby: false }).map((g) => g.name)).toEqual(["Alex", "Sam", "Jo"]);
  });
  it("availability sums every guest", () => {
    const o = { stays: [{ arriveAt: T, departAt: new Date(T.getTime() + 2 * D), partySize: 8, roomId: 1 }], blocks: [], maxOccupancy: 8, houseRoomIds: [1, 2, 3] };
    expect(dayStatus("2026-11-04", "UTC", o)).toBe("full");
  });
  it("other visitors see first names only, never private stays", () => {
    const names = new Map([[1, "Alex Kim"], [2, "Sam Lee"], [9, "Vic Viewer"]]);
    const base = { guestId: 1, partnerGuestId: null, status: "approved", arriveAt: T, departAt: new Date(T.getTime() + 2 * D), roomId: 1, guests: [
      { userId: 1, guestName: null, isPrimary: true, sortOrder: 0 }, { userId: 2, guestName: null, isPrimary: false, sortOrder: 1 }, { userId: null, guestName: "Pat Quincy", isPrimary: false, sortOrder: 2 } ] };
    const rooms = new Map([[1, { id: 1, name: "Basement", kind: "house" as const, locationLabel: null }]]);
    const out = publicStaysBetween(9, [{ id: 1, visibility: "public", ...base }, { id: 2, visibility: "private", ...base }], names, rooms, new Date(0), new Date(T.getTime() + 9 * D));
    expect(out).toHaveLength(1);
    expect(out[0].names).toBe("Alex, Sam & Pat");
    expect(out[0].place).toBe("At the Palace"); // the room name is never shared
    expect(JSON.stringify(out)).not.toMatch(/Kim|Lee|Quincy|Basement/);
  });
  it("room details and the house guide accept ANY guest with an account", () => {
    const st = { id: 1, roomId: 7, guestId: 1, partnerGuestId: null, status: "approved", departAt: new Date(Date.now() + D), guests: [
      { userId: 1, guestName: null, isPrimary: true, sortOrder: 0 }, { userId: 4, guestName: null, isPrimary: false, sortOrder: 1 } ] };
    const room = { id: 7, detailsVisibility: "staying_guests" as const };
    expect(canSeeRoomDetails({ id: 4, role: "visitor" }, room, [st], [], new Date())).toBe(true);
    expect(canSeeRoomDetails({ id: 5, role: "visitor" }, room, [st], [], new Date())).toBe(false);
    expect(canSeeGuideSection({ id: 4, role: "visitor" }, { visibility: "staying_guests" }, [st], new Set([7]), new Date())).toBe(true);
    expect(canSeeGuideSection({ id: 5, role: "visitor" }, { visibility: "staying_guests" }, [st], new Set([7]), new Date())).toBe(false);
    expect(guestRowsOf(st)).toHaveLength(2);
  });
});

describe("turnover cleaning for stays that share a room", () => {
  const T0 = new Date("2026-12-01T12:00:00Z").getTime();
  const at = (h: number) => new Date(T0 + h * H);
  const room = [{ id: 1, name: "Basement" }];
  const gen = (stays: { id: number; roomId: number | null; arriveAt: Date; departAt: Date }[]) => generateCleaningTasks(stays, [], room, { emptyRoomResetDays: 14 }, [], at(-1000));
  const kinds = (d: ReturnType<typeof gen>, kind: string) => d.filter((x) => x.kind === kind);

  it("one cluster: turnover and laundry only when the LAST guest leaves; one reset before the FIRST arrival", () => {
    const d = gen([
      { id: 1, roomId: 1, arriveAt: at(0), departAt: at(48) },
      { id: 2, roomId: 1, arriveAt: at(24), departAt: at(96) }, // overlaps #1 and leaves last
      { id: 3, roomId: 1, arriveAt: at(60), departAt: at(70) }, // inside #2
    ]);
    expect(kinds(d, "turnover").map((x) => [x.stayId, x.dueAt.getTime()])).toEqual([[2, at(96).getTime()]]);
    expect(kinds(d, "laundry").map((x) => x.stayId)).toEqual([2]);
    expect(kinds(d, "pre_arrival_reset").map((x) => x.stayId)).toEqual([1]);
  });
  it("separate stays (even back to back) are separate clusters", () => {
    const d = gen([
      { id: 1, roomId: 1, arriveAt: at(0), departAt: at(48) },
      { id: 2, roomId: 1, arriveAt: at(48), departAt: at(96) },
    ]);
    expect(kinds(d, "turnover").map((x) => x.stayId).sort()).toEqual([1, 2]);
    expect(kinds(d, "pre_arrival_reset").map((x) => x.stayId)).toEqual([1]); // #2 follows #1 closely
  });
  it("urgent only looks at the next arrival after the cluster", () => {
    const d = gen([
      { id: 1, roomId: 1, arriveAt: at(0), departAt: at(48) },
      { id: 2, roomId: 1, arriveAt: at(24), departAt: at(72) },
      { id: 3, roomId: 1, arriveAt: at(80), departAt: at(120) },
    ]);
    expect(kinds(d, "turnover").find((x) => x.stayId === 2)!.urgent).toBe(true); // #3 arrives within a day of #2 leaving
  });
  it("is deterministic and idempotent (same keys every run, one turnover per cluster)", () => {
    const stays = [
      { id: 5, roomId: 1, arriveAt: at(0), departAt: at(48) },
      { id: 4, roomId: 1, arriveAt: at(0), departAt: at(48) }, // identical dates: lowest id leaves "last"
    ];
    const a = gen(stays).map((x) => x.autoKey);
    const b = gen([...stays].reverse()).map((x) => x.autoKey);
    expect(a.sort()).toEqual(b.sort());
    expect(kinds(gen(stays), "turnover")).toHaveLength(1);
    expect(kinds(gen(stays), "pre_arrival_reset")).toHaveLength(1);
  });
});

describe("multi-guest stays against the database", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const roomIds: Record<string, number> = {};
  const sent: { to: string; subject: string; text: string }[] = [];
  let toInput: (d: Date, tz: string) => string;
  const TZ = "America/New_York";
  const when = (days: number, hh = 15) => { const d = new Date(Date.now() + days * D); d.setUTCHours(hh + 4, 0, 0, 0); return toInput(d, TZ); };
  const asUser = (n: string | null) => { currentUid = n ? ids[n] : null; };
  const stays = () => import("@/app/actions/stays");
  const reqs = () => import("@/app/actions/requests");
  const portal = () => import("@/app/actions/portal");
  const savedId = async (p: Promise<unknown>) => {
    try { await p; } catch (e) { const m = String((e as Error).message).match(/NEXT_REDIRECT:\/(?:stays|my-stays)\/(\d+)/); if (m) return Number(m[1]); throw e; }
    throw new Error("expected redirect");
  };
  const guestsOf = async (stayId: number) => (await db.select().from(schema.stayGuests)).filter((g) => g.stayId === stayId).sort((a, b) => a.sortOrder - b.sortOrder);
  const base = (over: Record<string, string | string[]> = {}) => ({ guestId: String(ids.Alex), arriveAt: when(10), departAt: when(13), visibility: "public", ...over });

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    ({ toInputValue: toInput } = await import("@/lib/time"));
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Alex Kim", email: "alex@example.com", role: "visitor" },
      { name: "Sam Lee", email: "sam@example.com", role: "visitor" },
      { name: "Jo Park", email: "jo@example.com", role: "visitor" },
      { name: "Eve Outsider", email: "eve@example.com", role: "visitor" },
      { name: "Dee Disabled", email: "dee@example.com", role: "visitor", disabled: true },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) { ids[r.name.split(" ")[0]] = r.id; (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id); }
    await db.insert(schema.settings).values({ icsToken: "tok", maxOccupancy: 12 });
    const rr = await db.insert(schema.rooms).values([
      { name: "Basement", sleeps: 2, kind: "house" },
      { name: "Mia's place", sleeps: 2, kind: "external", locationLabel: "Mia's", address: "SENTINEL-12 Hidden Lane", detailsVisibility: "staying_guests" },
    ]).returning();
    for (const r of rr) roomIds[r.name] = r.id;
    await db.insert(schema.houseGuideSections).values([{ title: "Door", body: "Code 4242", sortOrder: 1, visibility: "staying_guests" }]);
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async (m) => { sent.push(m); });
  }, 60000);

  it("migration backfill ran: no rows yet, helper falls back; then admin books 3 people into a sleeps-2 room", async () => {
    asUser("Ada");
    const s = await stays();
    const id = await savedId(s.saveStay(null, fd(base({ roomId: String(roomIds.Basement), guestUserId: [String(ids.Sam), String(ids.Jo)], guestName: ["Pat (Jo's friend)"], dogCount: "0" }))));
    const rows = await guestsOf(id);
    expect(rows.map((r) => [r.userId, r.guestName, r.isPrimary, r.sortOrder])).toEqual([[ids.Alex, null, true, 0], [ids.Sam, null, false, 1], [ids.Jo, null, false, 2], [null, "Pat (Jo's friend)", false, 3]]);
    const stay = (await db.select().from(schema.stays)).find((x) => x.id === id)!;
    expect(stay.guestId).toBe(ids.Alex);
    expect(stay.partnerGuestId).toBe(ids.Sam); // first other member, mirrored for compatibility
    const { loadHouse, partySizeOf, ruleContext, toStayLike } = await import("@/lib/data");
    const { checkStay, hasBlock } = await import("@/lib/rules");
    const house = await loadHouse();
    const h = house.stays.find((x) => x.id === id)!;
    expect(partySizeOf(h)).toBe(4);
    const w = checkStay(toStayLike(h, house.userById, house.roomById), ruleContext(house, h));
    expect(w.map((x) => x.code)).toContain("ROOM_OVER_CAPACITY");
    expect(w.find((x) => x.code === "ROOM_OVER_CAPACITY")!.message).toContain("Sleeps 2 — 4 people booked");
    expect(hasBlock(w)).toBe(false);
    // approve: needs the "approve anyway" tick, then goes through
    expect((await s.approveStay(null, fd({ id: String(id) })))?.error).toMatch(/Approve anyway/);
    expect((await s.approveStay(null, fd({ id: String(id), override: "on" })))?.ok).toBe(true);
    expect((await db.select().from(schema.stays)).find((x) => x.id === id)!.status).toBe("approved");
  });

  it("a second stay overlapping in the same room warns ('Room shared with …') but never blocks", async () => {
    asUser("Ada");
    const s = await stays();
    const id = await savedId(s.saveStay(null, fd(base({ guestId: String(ids.Eve), roomId: String(roomIds.Basement), arriveAt: when(11), departAt: when(12) }))));
    const { loadHouse, ruleContext, toStayLike } = await import("@/lib/data");
    const { checkStay, hasBlock } = await import("@/lib/rules");
    const house = await loadHouse();
    const e = house.stays.find((x) => x.id === id)!;
    const w = checkStay(toStayLike(e, house.userById, house.roomById), ruleContext(house, e));
    const shared = w.find((x) => x.code === "ROOM_DOUBLE_BOOKED")!;
    expect(shared.severity).toBe("warn");
    expect(shared.message).toMatch(/^Room shared with Alex, Sam, Jo & Pat \(/);
    expect(hasBlock(w)).toBe(false);
    expect((await s.approveStay(null, fd({ id: String(id), override: "on" })))?.ok).toBe(true);
  });

  it("shared-room cleaning: one turnover at the last departure, one reset before the first arrival (idempotent)", async () => {
    const { syncCleaning } = await import("@/lib/sync");
    await syncCleaning();
    await syncCleaning();
    const tasks = (await db.select().from(schema.cleaningTasks)).filter((t) => t.roomId === roomIds.Basement);
    expect(tasks.filter((t) => t.kind === "turnover")).toHaveLength(1);
    expect(tasks.filter((t) => t.kind === "laundry")).toHaveLength(1);
    expect(tasks.filter((t) => t.kind === "pre_arrival_reset")).toHaveLength(1);
    const first = (await db.select().from(schema.stays)).find((x) => x.guestId === ids.Alex)!;
    expect(tasks.find((t) => t.kind === "turnover")!.stayId).toBe(first.id); // Alex's party leaves last (Eve's is inside it)
  });

  it("a non-primary guest sees the stay in My stays; an outsider does not", async () => {
    const { loadMyStays, loadStayDetail } = await import("@/lib/portal-data");
    const mine = await loadMyStays({ id: ids.Jo, role: "visitor", name: "Jo" }, new Date());
    expect(mine.upcoming.length + mine.pending.length).toBe(1);
    const stayId = [...mine.upcoming, ...mine.pending][0].id;
    expect([...mine.upcoming, ...mine.pending][0].withPartner).toBe("Alex, Sam & Pat");
    expect(await loadStayDetail({ id: ids.Jo, role: "visitor", name: "Jo" }, stayId, new Date())).not.toBeNull();
    const none = await loadMyStays({ id: ids.Dee, role: "visitor", name: "Dee" }, new Date());
    expect(none.upcoming.length + none.pending.length + none.past.length).toBe(0);
    expect(await loadStayDetail({ id: ids.Dee, role: "visitor", name: "Dee" }, stayId, new Date())).toBeNull();
    // the requester (primary) may edit; others only view
    expect((await loadStayDetail({ id: ids.Alex, role: "visitor", name: "Alex" }, stayId, new Date()))!.isRequester).toBe(true);
    expect((await loadStayDetail({ id: ids.Jo, role: "visitor", name: "Jo" }, stayId, new Date()))!.isRequester).toBe(false);
  });

  it("external place: a non-primary guest gets the address, the outsider does not; guide section follows any guest", async () => {
    asUser("Ada");
    const s = await stays();
    const id = await savedId(s.saveStay(null, fd(base({ guestId: String(ids.Alex), roomId: String(roomIds["Mia's place"]), guestUserId: [String(ids.Sam)], arriveAt: when(20), departAt: when(22) }))));
    expect((await s.approveStay(null, fd({ id: String(id), override: "on" })))?.ok).toBe(true);
    const { loadStayDetail, loadGuide } = await import("@/lib/portal-data");
    const sam = await loadStayDetail({ id: ids.Sam, role: "visitor", name: "Sam" }, id, new Date());
    expect(sam!.stay.details?.address).toBe("SENTINEL-12 Hidden Lane");
    expect(JSON.stringify(await loadStayDetail({ id: ids.Alex, role: "visitor", name: "Alex" }, id, new Date()))).toContain("SENTINEL-12");
    const lg = loadGuide;
    // house stay (Jo is a non-primary guest on the Basement stay) opens the staying_guests section
    expect((await lg({ id: ids.Jo, role: "visitor", name: "Jo" }, new Date())).map((g) => g.title)).toEqual(["Door"]);
    expect((await lg({ id: ids.Eve, role: "visitor", name: "Eve" }, new Date())).map((g) => g.title)).toEqual(["Door"]);
    expect((await lg({ id: ids.Dee, role: "visitor", name: "Dee" }, new Date())).map((g) => g.title)).toEqual([]);
  });

  it("comment threads: every guest on the stay plus admins; outsiders are refused", async () => {
    const { canAccessThread } = await import("@/lib/threads");
    const first = (await db.select().from(schema.stays)).find((x) => x.guestId === ids.Alex && x.roomId === roomIds.Basement)!;
    expect((await canAccessThread({ id: ids.Jo, role: "visitor" }, "stay", first.id)).ok).toBe(true);
    expect((await canAccessThread({ id: ids.Sam, role: "visitor" }, "stay", first.id)).ok).toBe(true);
    expect((await canAccessThread({ id: ids.Ada, role: "admin" }, "stay", first.id)).ok).toBe(true);
    expect((await canAccessThread({ id: ids.Dee, role: "visitor" }, "stay", first.id)).ok).toBe(false);
    expect((await canAccessThread({ id: ids.Eve, role: "visitor" }, "stay", first.id)).ok).toBe(false);
  });

  it("visitor request: me + members with accounts + typed names; disabled members and me-twice are dropped", async () => {
    asUser("Jo");
    const p = await portal();
    const id = await savedId(p.requestStay(null, fd({ arriveAt: when(30), departAt: when(32), guestUserId: [String(ids.Sam), String(ids.Dee), String(ids.Jo), String(ids.Sam)], guestName: ["Quinn", "  "], placeMode: "palace" })));
    const rows = await guestsOf(id);
    expect(rows.map((r) => [r.userId, r.guestName])).toEqual([[ids.Jo, null], [ids.Sam, null], [null, "Quinn"]]);
    expect((await db.select().from(schema.stays)).find((x) => x.id === id)!.guestId).toBe(ids.Jo);
    // the admin sees and edits the final list in the inbox
    asUser("Ada");
    const s = await stays();
    expect((await s.setStayGuests(null, fd({ id: String(id), guestId: String(ids.Jo), guestUserId: [String(ids.Sam), String(ids.Eve)], guestName: ["Quinn", "Rae"] })))?.ok).toBe(true);
    expect((await guestsOf(id)).map((r) => r.userId ?? r.guestName)).toEqual([ids.Jo, ids.Sam, ids.Eve, "Quinn", "Rae"]);
    // approving from the inbox tells every guest with an account (name-only guests have no account)
    const room = roomIds.Basement;
    const r = await (await reqs()).decideStayRequest(null, fd({ id: String(id), decision: "approved", roomId: String(room), override: "on", message: "See you!" }));
    expect(r?.ok).toBe(true);
    const approved = (await db.select().from(schema.notifications)).filter((n) => n.title === "Your stay was approved").map((n) => n.userId).sort();
    expect(approved).toEqual([ids.Jo, ids.Sam, ids.Eve].sort());
    expect(sent.filter((m) => /approved/i.test(m.subject)).map((m) => m.to).sort()).toEqual(["eve@example.com", "jo@example.com", "sam@example.com"]);
    // main guest must be on the list; unknown people are refused
    expect((await s.setStayGuests(null, fd({ id: String(id), guestId: "" })))?.error).toBeTruthy();
    expect((await s.setStayGuests(null, fd({ id: String(id), guestId: String(ids.Jo), guestUserId: ["99999"] })))?.error).toMatch(/no longer exists/);
    // only admins may edit
    asUser("Jo");
    await expect(s.setStayGuests(null, fd({ id: String(id), guestId: String(ids.Jo) }))).rejects.toThrow();
  });

  it("the day-before reminder goes to every guest with an account (once each)", async () => {
    const arrive = new Date(Date.now() + 26 * H);
    const [st] = await db.insert(schema.stays).values({ guestId: ids.Alex, partnerGuestId: ids.Sam, roomId: roomIds.Basement, arriveAt: arrive, departAt: new Date(arrive.getTime() + 2 * D), status: "approved" }).returning();
    await db.insert(schema.stayGuests).values([{ stayId: st.id, userId: ids.Alex, isPrimary: true, sortOrder: 0 }, { stayId: st.id, userId: ids.Sam, sortOrder: 1 }, { stayId: st.id, userId: ids.Jo, sortOrder: 2 }, { stayId: st.id, guestName: "Pat", sortOrder: 3 }]);
    const { runDaily } = await import("@/lib/cron-daily");
    const { dayKey } = await import("@/lib/time");
    // run "now" so that the arrival is tomorrow in the house time zone
    const now = new Date(arrive.getTime() - 24 * H);
    expect(dayKey(arrive, TZ) > dayKey(now, TZ)).toBe(true);
    const r1 = await runDaily(now);
    expect(r1.reminders).toBe(3);
    const mine = (await db.select().from(schema.notifications)).filter((n) => n.dedupeKey === `reminder:stay:${st.id}`).map((n) => n.userId).sort();
    expect(mine).toEqual([ids.Alex, ids.Sam, ids.Jo].sort());
    expect((await runDaily(now)).reminders).toBe(0);
  }, 60000);

  it("people with a place on any stay can't be deleted", async () => {
    asUser("Ada");
    const { deletePerson } = await import("@/app/actions/people");
    const r = await deletePerson(null, fd({ id: String(ids.Eve) }));
    expect(r?.error).toMatch(/stays on record/);
  });
});
