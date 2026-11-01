import { describe, expect, it } from "vitest";
import { dayStatus, monthAvailability, type AvOptions } from "@/lib/availability";
import { canSeeGuideSection } from "@/lib/guide";
import { parseMarkdown, safeHref } from "@/lib/markdown";
import { countdownDays, googleCalendarLink, othersAround, publicStaysBetween, reservedDates, rsvpSummary, stayBucket, type PRoomLabel, type PStay } from "@/lib/portal";
import { applyChange, describeChange, requestHeadsUp, validateRequestWindow } from "@/lib/requests";

const TZ = "America/New_York";
const d = (s: string) => new Date(s);
const av = (over: Partial<AvOptions> = {}): AvOptions => ({ stays: [], blocks: [], maxOccupancy: 6, houseRoomIds: [1, 2, 3, 4], ...over });

describe("availability (Open / Limited / Full / Hosts away / Not hosting)", () => {
  const day = "2026-11-10";
  const noon = d("2026-11-10T17:00:00Z");
  const stay = (people: number, roomId: number) => ({ arriveAt: d("2026-11-09T17:00:00Z"), departAt: d("2026-11-11T17:00:00Z"), partySize: people, roomId, external: false });
  it("open with nothing booked", () => expect(dayStatus(day, TZ, av())).toBe("open"));
  it("limited at half occupancy", () => expect(dayStatus(day, TZ, av({ stays: [stay(2, 1), stay(1, 2)] }))).toBe("limited"));
  it("limited when only one room is left of three or more", () => expect(dayStatus(day, TZ, av({ stays: [stay(1, 1), stay(1, 2), stay(1, 3)].slice(0, 3), maxOccupancy: 20 }))).toBe("limited"));
  it("full at max occupancy", () => expect(dayStatus(day, TZ, av({ stays: [stay(2, 1), stay(2, 2), stay(2, 3)] }))).toBe("full"));
  it("full when every house room is taken", () => expect(dayStatus(day, TZ, av({ houseRoomIds: [1, 2], stays: [stay(1, 1), stay(1, 2)], maxOccupancy: 20 }))).toBe("full"));
  it("external stays do not use house capacity", () => expect(dayStatus(day, TZ, av({ stays: [{ ...stay(4, 9), external: true }] }))).toBe("open"));
  it("hosts away and not hosting win over capacity", () => {
    expect(dayStatus(day, TZ, av({ blocks: [{ kind: "away", startAt: noon, endAt: d("2026-11-10T20:00:00Z") }] }))).toBe("hosts_away");
    expect(dayStatus(day, TZ, av({ blocks: [{ kind: "away", startAt: noon, endAt: d("2026-11-10T20:00:00Z") }, { kind: "not_hosting", startAt: noon, endAt: d("2026-11-10T20:00:00Z") }] }))).toBe("not_hosting");
  });
  it("a stay departing in the morning does not make the departure day busy for the next day", () => {
    const s = { arriveAt: d("2026-11-08T17:00:00Z"), departAt: d("2026-11-10T15:00:00Z"), partySize: 6, roomId: 1, external: false };
    expect(dayStatus("2026-11-11", TZ, av({ stays: [s] }))).toBe("open");
    expect(dayStatus("2026-11-09", TZ, av({ stays: [s] }))).toBe("full");
  });
  it("monthAvailability covers every day of the month", () => {
    const m = monthAvailability("2026-02", TZ, av());
    expect(Object.keys(m)).toHaveLength(28);
  });
});

describe("request validation", () => {
  const now = d("2026-11-01T12:00:00Z");
  const lim = { maxNights: 14, maxAheadDays: 183 };
  it("accepts a normal request", () => expect(validateRequestWindow(d("2026-11-10T20:00:00Z"), d("2026-11-12T15:00:00Z"), now, lim)).toBeNull());
  it("rejects end before start, the past, too long, too far ahead", () => {
    expect(validateRequestWindow(d("2026-11-12T20:00:00Z"), d("2026-11-10T15:00:00Z"), now, lim)).toMatch(/after arrival/);
    expect(validateRequestWindow(d("2026-10-01T20:00:00Z"), d("2026-10-03T15:00:00Z"), now, lim)).toMatch(/past/);
    expect(validateRequestWindow(d("2026-11-10T20:00:00Z"), d("2026-12-10T15:00:00Z"), now, lim)).toMatch(/14 nights/);
    expect(validateRequestWindow(d("2027-08-10T20:00:00Z"), d("2027-08-12T15:00:00Z"), now, lim)).toMatch(/months ahead/);
  });
  it("respects admin-configured limits", () => {
    expect(validateRequestWindow(d("2026-11-10T20:00:00Z"), d("2026-11-14T15:00:00Z"), now, { maxNights: 2, maxAheadDays: 183 })).toMatch(/2 nights/);
  });
});

describe("heads-ups are privacy-safe", () => {
  it("mentions away, full and dogs, never names or notes", () => {
    const full: AvOptions = av({ stays: [{ arriveAt: d("2026-11-03T05:00:00Z"), departAt: d("2026-11-04T05:00:00Z"), partySize: 6, roomId: 1 }], blocks: [{ kind: "away", startAt: d("2026-11-10T05:00:00Z"), endAt: d("2026-11-13T05:00:00Z") }] });
    const out = requestHeadsUp({ arriveAt: d("2026-11-03T20:00:00Z"), departAt: d("2026-11-11T15:00:00Z"), tz: TZ, bringingDog: true, av: full, dogStays: [{ arriveAt: d("2026-11-05T00:00:00Z"), departAt: d("2026-11-07T00:00:00Z") }] });
    const text = out.join(" ");
    expect(text).toMatch(/Hosts are away Nov 10/);
    expect(text).toMatch(/house is full Nov 3/);
    expect(text).toMatch(/Another dog is visiting/);
  });
  it("is empty when nothing is notable", () => {
    expect(requestHeadsUp({ arriveAt: d("2026-11-20T20:00:00Z"), departAt: d("2026-11-21T15:00:00Z"), tz: TZ, bringingDog: false, av: av(), dogStays: [] })).toEqual([]);
  });
});

describe("change requests", () => {
  const base = { proposedArriveAt: null, proposedDepartAt: null, proposedRoomId: null, proposedCancel: false };
  it("applies only what was proposed", () => {
    expect(applyChange({ ...base, proposedDepartAt: d("2026-11-14T00:00:00Z") })).toEqual({ departAt: d("2026-11-14T00:00:00Z") });
    expect(applyChange({ ...base, proposedRoomId: 3, proposedArriveAt: d("2026-11-09T00:00:00Z") })).toEqual({ roomId: 3, arriveAt: d("2026-11-09T00:00:00Z") });
    expect(applyChange({ ...base })).toEqual({});
  });
  it("cancel wins over everything", () => expect(applyChange({ ...base, proposedCancel: true, proposedRoomId: 3 })).toEqual({ status: "cancelled" }));
  it("describes the change", () => {
    expect(describeChange({ ...base, proposedCancel: true }, String)).toBe("Cancel this stay");
    expect(describeChange({ ...base, proposedRoomId: 2 }, String, () => "Den")).toBe("room: Den");
  });
});

describe("house guide visibility", () => {
  const houseRooms = new Set([1, 2]);
  const now = d("2026-11-10T12:00:00Z");
  const stay = (over: Record<string, unknown> = {}) => ({ roomId: 1, guestId: 7, partnerGuestId: null, status: "approved", departAt: d("2026-11-12T12:00:00Z"), ...over }) as Parameters<typeof canSeeGuideSection>[2][number];
  const sec = (visibility: "everyone_signed_in" | "staying_guests" | "admins_only") => ({ visibility });
  it("admins see all; signed-out sees none", () => {
    expect(canSeeGuideSection({ id: 1, role: "admin" }, sec("admins_only"), [], houseRooms, now)).toBe(true);
    expect(canSeeGuideSection(null, sec("everyone_signed_in"), [], houseRooms, now)).toBe(false);
  });
  it("everyone_signed_in is visible to any visitor; admins_only to none", () => {
    expect(canSeeGuideSection({ id: 7, role: "visitor" }, sec("everyone_signed_in"), [], houseRooms, now)).toBe(true);
    expect(canSeeGuideSection({ id: 7, role: "visitor" }, sec("admins_only"), [stay()], houseRooms, now)).toBe(false);
  });
  it("staying_guests needs an approved HOUSE stay, until one day after departure", () => {
    const v = { id: 7, role: "visitor" as const };
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay()], houseRooms, now)).toBe(true);
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay({ status: "requested" })], houseRooms, now)).toBe(false);
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay({ roomId: 99 })], houseRooms, now)).toBe(false);
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay({ guestId: 8 })], houseRooms, now)).toBe(false);
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay({ guestId: 8, partnerGuestId: 7 })], houseRooms, now)).toBe(true);
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay()], houseRooms, d("2026-11-13T11:00:00Z"))).toBe(true);
    expect(canSeeGuideSection(v, sec("staying_guests"), [stay()], houseRooms, d("2026-11-13T13:00:00Z"))).toBe(false);
  });
});

describe("markdown is safe", () => {
  it("never produces javascript: or data: links", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
    expect(safeHref("https://example.com")).toBe("https://example.com");
    const blocks = parseMarkdown("[x](javascript:alert(1)) and [ok](https://e.com) and [m](mailto:a@b.c)");
    const inl = JSON.stringify(blocks);
    expect(inl).not.toContain("javascript:");
    expect(inl).toContain("https://e.com");
  });
  it("keeps raw HTML as inert text", () => {
    const blocks = parseMarkdown("<script>alert(1)</script> <img src=x onerror=alert(1)>");
    expect(blocks[0]).toMatchObject({ t: "p" });
    // text nodes only: no element/tag structure type exists besides b/i/code/a
    expect(JSON.stringify(blocks)).not.toMatch(/"t":"(script|img|html)"/);
  });
  it("renders headings and lists", () => {
    const b = parseMarkdown("# Wi-Fi\n\n- one\n- two\n\n1. a\n2. b");
    expect(b.map((x) => x.t)).toEqual(["h", "ul", "ol"]);
  });
});

describe("portal helpers", () => {
  const names = new Map([[1, "Viv Viewer"], [2, "Pat Private"], [3, "Pia Public"], [4, "Pal Partner"]]);
  const rooms = new Map<number, PRoomLabel>([[10, { id: 10, name: "SECRET-ROOM-NAME", kind: "house", locationLabel: null }], [20, { id: 20, name: "Mia's flat", kind: "external", locationLabel: "Mia's place" }]]);
  const st = (id: number, guestId: number, over: Partial<PStay> = {}): PStay => ({ id, guestId, partnerGuestId: null, status: "approved", visibility: "public", arriveAt: d("2026-11-10T00:00:00Z"), departAt: d("2026-11-14T00:00:00Z"), roomId: 10, ...over });
  const stays = [st(1, 1), st(2, 2, { visibility: "private" }), st(3, 3, { partnerGuestId: 4, roomId: 20 }), st(4, 3, { status: "requested" })];
  it("who's in town: public approved only, first names, no house room names", () => {
    const out = publicStaysBetween(1, stays, names, rooms, d("2026-11-09T00:00:00Z"), d("2026-11-16T00:00:00Z"));
    const json = JSON.stringify(out);
    expect(out.map((o) => o.names)).toEqual(["Viv", "Pia & Pal"]);
    expect(json).not.toContain("Pat");
    expect(json).not.toContain("Private");
    expect(json).not.toContain("SECRET-ROOM-NAME");
    expect(json).toContain("Mia's place");
  });
  it("others around excludes your own party", () => {
    const out = othersAround(1, stays[0], stays, names, rooms);
    expect(out.map((o) => o.names)).toEqual(["Pia & Pal"]);
  });
  it("rsvp summary lists yes/maybe first names and never 'no'", () => {
    const o = d("2026-11-12T23:00:00Z");
    const rows = [
      { eventId: 5, userId: 2, occurrenceStart: o, rsvp: "yes" as const },
      { eventId: 5, userId: 3, occurrenceStart: o, rsvp: "maybe" as const },
      { eventId: 5, userId: 4, occurrenceStart: o, rsvp: "no" as const },
      { eventId: 5, userId: 1, occurrenceStart: d("2026-11-19T23:00:00Z"), rsvp: "yes" as const },
    ];
    const s = rsvpSummary(rows, 1, 5, o, names);
    expect(s).toMatchObject({ mine: null, yes: ["Pat"], maybe: ["Pia"], yesCount: 1 });
    expect(JSON.stringify(s)).not.toContain("Pal");
  });
  it("reserved dates carry no names or stay ids", () => {
    const out = reservedDates([{ gameId: 1, kind: "reserve", status: "approved", forDate: "2026-11-12" }, { gameId: 1, kind: "reserve", status: "pending", forDate: "2026-11-13" }, { gameId: 2, kind: "suggest", status: "approved", forDate: null }, { gameId: 1, kind: "reserve", status: "approved", forDate: "2026-10-01" }], "2026-11-01");
    expect(out).toEqual([{ gameId: 1, date: "2026-11-12" }]);
  });
  it("stay buckets and countdown", () => {
    const now = d("2026-11-10T12:00:00Z");
    expect(stayBucket({ status: "requested", departAt: now }, now)).toBe("pending");
    expect(stayBucket({ status: "approved", departAt: d("2026-11-11T00:00:00Z") }, now)).toBe("upcoming");
    expect(stayBucket({ status: "approved", departAt: d("2026-11-09T00:00:00Z") }, now)).toBe("past");
    expect(stayBucket({ status: "cancelled", departAt: d("2026-11-20T00:00:00Z") }, now)).toBe("past");
    expect(countdownDays(d("2026-11-13T12:00:00Z"), now)).toBe(3);
    expect(countdownDays(d("2026-11-09T12:00:00Z"), now)).toBe(0);
  });
  it("google calendar link", () => {
    const u = googleCalendarLink("Stay", d("2026-11-10T20:00:00Z"), d("2026-11-12T15:00:00Z"), "x");
    expect(u).toContain("calendar.google.com");
    expect(u).toContain("20261110T200000Z%2F20261112T150000Z");
  });
});
