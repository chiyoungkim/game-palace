import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkStay } from "@/lib/rules";
import { generateCleaningTasks } from "@/lib/rules/cleaning";
import { buildMyStays, buildSharedPlaces, buildVisitorView } from "@/lib/visitor";
import { ctx, stay, at, D, H } from "./helpers";

const ext = { id: 9, name: "Mia's place", sleeps: 2 as number | null, dogFriendly: false, kind: "external" as const };
const codes = (w: { code: string }[]) => w.map((x) => x.code);
const extStay = (o = {}) => stay({ roomId: 9, external: true, ...o });

describe("rules: external rooms", () => {
  it("do not count toward house capacity, dogs or pet allergy; DOG_ROOM does not apply", () => {
    const others = [extStay({ id: 1, partySize: 2, bringingDog: true, dogCount: 2, petAllergy: true })];
    const settings = { maxOccupancy: 2, maxDogs: 1, turnoverBufferHours: 3, emptyRoomResetDays: 14 };
    // a house stay is unaffected by the external party
    const house = stay({ id: 2, roomId: 1, partySize: 2, petAllergy: true });
    expect(codes(checkStay(house, ctx({ approvedStays: others, settings })))).toEqual([]);
    // an external stay is not checked against house capacity/dogs/allergies either
    const mine = extStay({ id: 3, partySize: 2, bringingDog: true, dogCount: 2, petAllergy: true });
    const w = checkStay(mine, ctx({ room: ext, settings, approvedStays: [stay({ id: 4, roomId: 1, partySize: 2, bringingDog: true, dogCount: 2, petAllergy: true })] }));
    for (const c of ["HOUSE_OVER_CAPACITY", "TOO_MANY_DOGS", "PET_ALLERGY", "DOG_ROOM"]) expect(codes(w)).not.toContain(c);
  });
  it("house stays still count each other (regression)", () => {
    const settings = { maxOccupancy: 2, maxDogs: 8, turnoverBufferHours: 3, emptyRoomResetDays: 14 };
    const w = checkStay(stay({ id: 2, roomId: 2, partySize: 2 }), ctx({ approvedStays: [stay({ id: 1, roomId: 1, partySize: 2 })], settings }));
    expect(codes(w)).toContain("HOUSE_OVER_CAPACITY");
  });
  it("double booking an external room is a warning, not a block", () => {
    const w = checkStay(extStay({ id: 2 }), ctx({ room: ext, approvedStays: [extStay({ id: 1 })] }));
    const d = w.find((x) => x.code === "ROOM_DOUBLE_BOOKED");
    expect(d?.severity).toBe("warn");
    // house rooms are shareable too now
    const h = checkStay(stay({ id: 2 }), ctx({ approvedStays: [stay({ id: 1 })] }));
    expect(h.find((x) => x.code === "ROOM_DOUBLE_BOOKED")?.severity).toBe("warn");
  });
  it("ROOM_OVER_CAPACITY sums overlapping approved parties when sleeps is set; none when sleeps is null", () => {
    const sleeps2 = { ...ext, sleeps: 2 };
    expect(codes(checkStay(extStay({ id: 2, partySize: 1 }), ctx({ room: sleeps2, approvedStays: [extStay({ id: 1, partySize: 1 })] })))).not.toContain("ROOM_OVER_CAPACITY");
    expect(codes(checkStay(extStay({ id: 2, partySize: 2 }), ctx({ room: sleeps2, approvedStays: [extStay({ id: 1, partySize: 1 })] })))).toContain("ROOM_OVER_CAPACITY");
    // non-overlapping stays are not summed
    expect(codes(checkStay(extStay({ id: 2, partySize: 2, arriveAt: at(100), departAt: at(150) }), ctx({ room: sleeps2, approvedStays: [extStay({ id: 1, partySize: 2 })] })))).not.toContain("ROOM_OVER_CAPACITY");
    const unknown = { ...ext, sleeps: null };
    expect(codes(checkStay(extStay({ id: 2, partySize: 2 }), ctx({ room: unknown, approvedStays: [extStay({ id: 1, partySize: 2 })] })))).not.toContain("ROOM_OVER_CAPACITY");
  });
  it("TIGHT_TURNOVER does not apply", () => {
    const back = extStay({ id: 2, arriveAt: at(48 + 1), departAt: at(96) });
    expect(codes(checkStay(back, ctx({ room: ext, approvedStays: [extStay({ id: 1 })] })))).not.toContain("TIGHT_TURNOVER");
    expect(codes(checkStay(stay({ id: 2, arriveAt: at(49), departAt: at(96) }), ctx({ approvedStays: [stay({ id: 1 })] })))).toContain("TIGHT_TURNOVER");
  });
  it("HOSTS_AWAY / NOT_HOSTING still apply", () => {
    const w = checkStay(extStay({ id: 2 }), ctx({
      room: ext,
      availability: [{ kind: "away", startAt: at(0), endAt: at(24) }, { kind: "not_hosting", startAt: at(10), endAt: at(30) }],
    }));
    expect(codes(w)).toEqual(expect.arrayContaining(["HOSTS_AWAY", "HOSTS_NOT_HOSTING"]));
  });
  it("an external stay does not count toward the house for a later house stay's allergy check", () => {
    const w = checkStay(stay({ id: 5, roomId: 1, petAllergy: true }), ctx({ approvedStays: [extStay({ id: 1, bringingDog: true, dogCount: 1 })] }));
    expect(codes(w)).not.toContain("PET_ALLERGY");
  });
  void D; void H;
});

describe("cleaning: external rooms", () => {
  it("generates no turnover/laundry/reset tasks for external rooms but still does for house rooms", () => {
    const rooms = [{ id: 1, name: "Den" }, { id: 9, name: "Mia's place", kind: "external" as const }];
    const stays = [
      { id: 1, roomId: 9, arriveAt: at(0), departAt: at(48) },
      { id: 2, roomId: 9, arriveAt: at(10), departAt: at(60) },
      { id: 3, roomId: 1, arriveAt: at(0), departAt: at(48) },
    ];
    const t = generateCleaningTasks(stays, [], rooms, { emptyRoomResetDays: 14 });
    expect(t.every((d) => d.roomId !== 9)).toBe(true);
    expect(t.filter((d) => d.roomId === 1).length).toBeGreaterThan(0);
  });
});

describe("visitor view: where people stay, and private details", () => {
  const sentinel = { address: "ADDR-SECRET 12 Butler St", hostContact: "CONTACT-SECRET 555-0000", link: "https://LINK-SECRET.example/room" };
  const room = { id: 9, name: "Mia's apartment 4B", kind: "external" as const, locationLabel: "Mia's place", detailsVisibility: "staying_guests" as const, ...sentinel };
  const house = { id: 1, name: "Library Loft", kind: "house" as const, locationLabel: null, detailsVisibility: "staying_guests" as const, address: null, hostContact: null, link: null };
  const st = (id: number, guestId: number, roomId: number | null, status = "approved", partnerGuestId: number | null = null) => ({
    id, guestId, partnerGuestId, roomId, status, arriveAt: at(0), departAt: at(48),
  });
  const now = at(1);

  it("shows only the viewer's own stays, with details only for the allowed one", () => {
    const stays = [st(1, 2, 9), st(2, 3, 9), st(3, 2, 1), st(4, 4, 9, "requested")];
    const mine = buildMyStays({ id: 2, role: "visitor" }, stays, [room, house], [], now);
    expect(mine.map((m) => m.id)).toEqual([1, 3]);
    expect(mine[0]).toMatchObject({ place: "Mia's place", external: true });
    expect(mine[0].details?.address).toBe(sentinel.address);
    expect(mine[0].details?.mapsUrl).toContain("google.com/maps/search/?api=1&query=" + encodeURIComponent(sentinel.address));
    expect(mine[1]).toMatchObject({ place: "Library Loft", details: null });
    // another visitor with a requested stay sees pending, no details
    const req = buildMyStays({ id: 4, role: "visitor" }, stays, [room, house], [], now);
    expect(req[0].status).toBe("requested");
    expect(JSON.stringify(req)).not.toMatch(/SECRET/);
    // a visitor with no stay there sees nothing of it
    expect(JSON.stringify(buildMyStays({ id: 5, role: "visitor" }, stays, [room, house], [], now))).toBe("[]");
  });
  it("partner gets details; explicit viewer gets them on a requested-free path; cancelled stay loses them", () => {
    const partner = buildMyStays({ id: 7, role: "visitor" }, [st(1, 2, 9, "approved", 7)], [room, house], [], now);
    expect(partner[0].details?.hostContact).toBe(sentinel.hostContact);
    expect(buildMyStays({ id: 2, role: "visitor" }, [st(1, 2, 9, "cancelled")], [room], [], now)).toEqual([]);
    const adminsOnly = { ...room, detailsVisibility: "admins_only" as const };
    expect(buildMyStays({ id: 2, role: "visitor" }, [st(1, 2, 9)], [adminsOnly], [], now)[0].details).toBeNull();
    expect(buildMyStays({ id: 2, role: "visitor" }, [st(1, 2, 9)], [adminsOnly], [{ roomId: 9, userId: 2 }], now)[0].details?.address).toBe(sentinel.address);
  });
  it("the shared calendar view carries only the public label, never address/contact/link/private name", () => {
    const view = buildVisitorView({
      tz: "America/New_York", events: [], availability: [], reservations: [], games: [],
      stays: [{ id: 1, status: "approved", visibility: "public", arriveAt: at(0), departAt: at(48), guestName: "Sam Okafor", location: room.locationLabel, place: "external" }],
    });
    const json = JSON.stringify(view);
    expect(json).toContain("Sam · Mia's place");
    expect(json).not.toMatch(/SECRET|Butler|4B/);
  });
});

describe("Places shared with you", () => {
  const sentinel = { address: "ADDR-SECRET 1 Main", hostContact: "CONTACT-SECRET", link: "https://LINK-SECRET.example" };
  const mkRoom = (id: number, v: "admins_only" | "staying_guests" | "everyone_signed_in") => ({ id, name: `R${id}`, kind: "external" as const, locationLabel: `Place ${id}`, detailsVisibility: v, ...sentinel });
  const st = (id: number, guestId: number, roomId: number, o: Record<string, unknown> = {}) => ({ id, guestId, partnerGuestId: null, roomId, status: "approved", visibility: "public", arriveAt: at(24), departAt: at(72), ...o });
  const names = new Map([[2, "Sam Okafor"], [3, "Pat Quinn"], [4, "Vic Visitor"]]);
  const now = at(1);
  const list = (viewerId: number, rooms: ReturnType<typeof mkRoom>[], stays: ReturnType<typeof st>[], viewers: { roomId: number; userId: number }[] = []) =>
    buildSharedPlaces({ id: viewerId, role: "visitor" }, stays, rooms, viewers, names, now);

  it("an explicit viewer sees the place, details and the public stays (first names)", () => {
    const r = list(4, [mkRoom(9, "admins_only")], [st(1, 2, 9)], [{ roomId: 9, userId: 4 }]);
    expect(r).toHaveLength(1);
    expect(r[0].label).toBe("Place 9");
    expect(r[0].details.address).toBe(sentinel.address);
    expect(r[0].stays.map((s) => s.names)).toEqual(["Sam"]);
  });
  it("everyone_signed_in shows it to any visitor", () => {
    expect(list(4, [mkRoom(9, "everyone_signed_in")], [st(1, 2, 9)])).toHaveLength(1);
  });
  it("a staying_guests room is not shown to a non-staying visitor, and nothing leaks", () => {
    const r = list(4, [mkRoom(9, "staying_guests")], [st(1, 2, 9)]);
    expect(r).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/SECRET/);
  });
  it("a viewer already shown the room under Your stays is not listed again", () => {
    expect(list(2, [mkRoom(9, "everyone_signed_in")], [st(1, 2, 9)])).toEqual([]);
  });
  it("private, requested, past and far-future stays are never listed (room hidden if nothing remains)", () => {
    const rooms = [mkRoom(9, "everyone_signed_in")];
    expect(list(4, rooms, [st(1, 2, 9, { visibility: "private" })])).toEqual([]);
    expect(list(4, rooms, [st(1, 2, 9, { status: "requested" })])).toEqual([]);
    expect(list(4, rooms, [st(1, 2, 9, { arriveAt: at(-100), departAt: at(-50) })])).toEqual([]);
    expect(list(4, rooms, [st(1, 2, 9, { arriveAt: at(61 * 24), departAt: at(63 * 24) })])).toEqual([]);
    const mixed = list(4, rooms, [st(1, 2, 9, { visibility: "private" }), st(2, 3, 9)]);
    expect(mixed[0].stays.map((s) => s.names)).toEqual(["Pat"]);
  });
  it("house rooms are never listed", () => {
    expect(list(4, [{ ...mkRoom(9, "everyone_signed_in"), kind: "house" as never }], [st(1, 2, 9)])).toEqual([]);
  });
});

describe("loader keeps private room details out of the palace data", () => {
  it("loadPalaceInput exposes locationLabel only", async () => {
    process.env.PGLITE_DIR = "memory://";
    const dbmod = await import("@/db");
    const db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const [u] = await db.insert(dbmod.schema.users).values({ name: "Sam Okafor", email: "sam@example.com" }).returning();
    const [r] = await db.insert(dbmod.schema.rooms).values({
      name: "Mia's apartment 4B", kind: "external", locationLabel: "Mia's place", sleeps: null, address: "ADDR-SECRET", hostContact: "CONTACT-SECRET", link: "https://LINK-SECRET.example",
    }).returning();
    await db.insert(dbmod.schema.stays).values({ guestId: u.id, roomId: r.id, arriveAt: new Date(), departAt: new Date(Date.now() + 2 * 86400_000), status: "approved", visibility: "public" });
    const { loadPalaceInput } = await import("@/lib/palace-data");
    const { input, games } = await loadPalaceInput({ from: new Date(Date.now() - 86400_000), to: new Date(Date.now() + 10 * 86400_000) });
    const json = JSON.stringify(buildVisitorView({ ...input, games }));
    expect(json).toContain("Sam · Mia's place");
    expect(json).not.toMatch(/SECRET|4B/);
  }, 30000);
});
