import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { appUrl } from "@/lib/auth";
import { loadHouse, type Stay } from "@/lib/data";
import { expandEvents, occHref, type EventOccurrence } from "@/lib/occurrences";
import { guestNamesOf, guestRowsOf, joinNames } from "@/lib/stay-guests";
import { dayKey, parseLocalInput, shiftDayKey } from "@/lib/time";

type HouseData = Awaited<ReturnType<typeof loadHouse>>;
type UserRow = HouseData["users"][number];

export interface TripPerson { gpUserId: string | null; name: string; email: string | null; rsvp?: "maybe" }
export interface Trip {
  kind: "stay" | "event";
  id: string;
  title: string;
  start: string;
  end: string;
  /** start date (yyyy-MM-dd) in the house time zone, so the receiver never shifts the day through UTC */
  localDate: string;
  place: string;
  people: TripPerson[];
  gpUrl: string;
}

export const MAX_TRIPS = 100;
const DAY = 86400_000;

/** Window from `from`/`to` (yyyy-MM-dd, house time zone); default 90 days back to 30 days ahead. null = invalid. */
export function tripWindow(from: string | null, to: string | null, tz: string, now: Date = new Date()): { from: Date; to: Date } | null {
  const ok = (v: string | null) => v == null || /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!ok(from) || !ok(to)) return null;
  try {
    const today = dayKey(now, tz);
    const a = parseLocalInput(from ?? shiftDayKey(today, -90), tz);
    const b = parseLocalInput(shiftDayKey(to ?? shiftDayKey(today, 30), 1), tz); // `to` is inclusive
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a || b.getTime() - a.getTime() > 800 * DAY) return null;
    return { from: a, to: b };
  } catch {
    return null;
  }
}

/** The enabled person behind an email (case-insensitive), or null. Unknown and disabled look the same. */
export function resolveRequester(house: Pick<HouseData, "users">, email: string | null): UserRow | null {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) return null;
  const u = house.users.find((x) => x.email?.toLowerCase() === e);
  return u && !u.disabled ? u : null;
}

const personOf = (u: UserRow | undefined, fallback: string): TripPerson => ({ gpUserId: u ? String(u.id) : null, name: u?.name ?? fallback, email: u?.email ?? null });

function stayTrip(s: Stay, house: HouseData, viewer: UserRow): Trip {
  const room = s.roomId != null ? house.roomById.get(s.roomId) : null;
  const external = room?.kind === "external";
  const placeLabel = external ? (room?.locationLabel?.trim() || room?.name || "Elsewhere") : "Game Palace";
  const names = joinNames(guestNamesOf(s, house.userById, { firstOnly: true }));
  const roomPart = room ? (external ? placeLabel : room.name) : null;
  const people = guestRowsOf(s).map((g) => (g.userId != null ? personOf(house.userById.get(g.userId), "Someone") : { gpUserId: null, name: g.guestName ?? "Guest", email: null }));
  return {
    kind: "stay",
    id: String(s.id),
    title: roomPart ? `${names} · ${roomPart}` : names,
    start: s.arriveAt.toISOString(),
    end: s.departAt.toISOString(),
    localDate: dayKey(s.arriveAt, house.settings.timezone),
    place: placeLabel,
    people,
    gpUrl: `${appUrl()}${viewer.role === "admin" ? "/stays/" : "/my-stays/"}${s.id}`,
  };
}

export const eventTripId = (o: { eventId: number; originalStart: Date }) => `${o.eventId}-${o.originalStart.toISOString()}`;

function eventTrip(o: EventOccurrence, house: HouseData, viewer: UserRow, rsvps: { userId: number; rsvp: string }[]): Trip {
  const people: TripPerson[] = [];
  const seen = new Set<number>();
  for (const r of rsvps) {
    if (r.rsvp === "no" || seen.has(r.userId)) continue;
    seen.add(r.userId);
    const p = personOf(house.userById.get(r.userId), "Someone");
    people.push(r.rsvp === "maybe" ? { ...p, rsvp: "maybe" } : p);
  }
  // the hosts (admins) are there unless they said no
  const declined = new Set(rsvps.filter((r) => r.rsvp === "no").map((r) => r.userId));
  for (const u of house.users) if (u.role === "admin" && !u.disabled && !seen.has(u.id) && !declined.has(u.id)) people.push(personOf(u, u.name));
  return {
    kind: "event",
    id: eventTripId(o),
    title: o.title,
    start: o.startAt.toISOString(),
    end: o.endAt.toISOString(),
    localDate: dayKey(o.startAt, house.settings.timezone),
    place: "Game Palace",
    people,
    gpUrl: `${appUrl()}${occHref(viewer.role === "admin" ? "/events" : "/welcome/events", o.eventId, o.originalStart)}`,
  };
}

const overlaps = (aS: Date, aE: Date, bS: Date, bE: Date) => aS < bE && aE > bS;

/** Stays that count as trips at all: approved, and at the house or at an external room (not "staying elsewhere"). */
const tripStay = (s: Stay) => s.status === "approved" && !s.staysElsewhere;

async function loadRsvps(eventIds: number[]) {
  if (eventIds.length === 0) return new Map<string, { userId: number; rsvp: string }[]>();
  const db = await getDb();
  const rows = await db.select().from(schema.eventRsvps).where(inArray(schema.eventRsvps.eventId, eventIds));
  const m = new Map<string, { userId: number; rsvp: string }[]>();
  for (const r of rows) {
    const k = `${r.eventId}|${r.occurrenceStart.getTime()}`;
    m.set(k, [...(m.get(k) ?? []), { userId: r.userId, rsvp: r.rsvp }]);
  }
  return m;
}

/**
 * Visibility, exactly as the contract says: a stay if you are one of its guests; an event occurrence if you RSVP'd yes/maybe
 * or are a guest on a stay overlapping it (that second route only for public events, so a staying guest never learns of a private one);
 * admins see everything approved/confirmed.
 */
async function collect(house: HouseData, who: UserRow, win: { from: Date; to: Date }, tz: string): Promise<{ stays: Stay[]; occs: { occ: EventOccurrence; rsvps: { userId: number; rsvp: string }[] }[] }> {
  const admin = who.role === "admin";
  const stays = house.stays.filter((s) => tripStay(s) && overlaps(s.arriveAt, s.departAt, win.from, win.to) && (admin || guestRowsOf(s).some((g) => g.userId === who.id)));
  const confirmed = house.events.filter((e) => e.status === "confirmed");
  const occs = expandEvents(confirmed, house.overrides, win, tz);
  const rsvps = await loadRsvps([...new Set(occs.map((o) => o.eventId))]);
  const mine = house.stays.filter((s) => tripStay(s) && guestRowsOf(s).some((g) => g.userId === who.id));
  const out: { occ: EventOccurrence; rsvps: { userId: number; rsvp: string }[] }[] = [];
  for (const occ of occs) {
    const rs = rsvps.get(`${occ.eventId}|${occ.originalStart.getTime()}`) ?? [];
    const rsvpd = rs.some((r) => r.userId === who.id && (r.rsvp === "yes" || r.rsvp === "maybe"));
    const staying = occ.event.visibility === "public" && mine.some((s) => overlaps(s.arriveAt, s.departAt, occ.startAt, occ.endAt));
    if (admin || rsvpd || staying) out.push({ occ, rsvps: rs });
  }
  return { stays, occs: out };
}

export async function listTrips(email: string | null, from: string | null, to: string | null, now: Date = new Date()): Promise<{ trips: Trip[] } | { error: "bad_window" }> {
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const win = tripWindow(from, to, tz, now);
  if (!win) return { error: "bad_window" };
  const who = resolveRequester(house, email);
  if (!who) return { trips: [] };
  const { stays, occs } = await collect(house, who, win, tz);
  const trips = [
    ...stays.map((s) => ({ t: stayTrip(s, house, who), at: s.arriveAt.getTime() })),
    ...occs.map(({ occ, rsvps }) => ({ t: eventTrip(occ, house, who, rsvps), at: occ.startAt.getTime() })),
  ].sort((a, b) => b.at - a.at).slice(0, MAX_TRIPS).map((x) => x.t);
  return { trips };
}

/** One trip, with the same visibility rule. null = not found or not allowed (indistinguishable on purpose). */
export async function getTrip(kind: string, id: string, email: string | null): Promise<Trip | null> {
  const house = await loadHouse();
  const who = resolveRequester(house, email);
  return who ? tripFor(house, who, kind, id) : null;
}

/** Same as getTrip, for a signed-in person (by id: people without an email can use the "Split this in Tally" buttons too). */
export async function getTripForUser(userId: number, kind: string, id: string): Promise<Trip | null> {
  const house = await loadHouse();
  const who = house.users.find((u) => u.id === userId && !u.disabled);
  return who ? tripFor(house, who, kind, id) : null;
}

async function tripFor(house: HouseData, who: UserRow, kind: string, id: string): Promise<Trip | null> {
  const tz = house.settings.timezone;
  if (kind === "stay") {
    if (!/^\d{1,9}$/.test(id)) return null;
    const s = house.stays.find((x) => x.id === Number(id));
    if (!s || !tripStay(s)) return null;
    if (who.role !== "admin" && !guestRowsOf(s).some((g) => g.userId === who.id)) return null;
    return stayTrip(s, house as HouseData, who);
  }
  if (kind === "event") {
    const m = /^(\d{1,9})-(\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/.exec(id);
    if (!m) return null;
    const original = new Date(m[2]);
    if (Number.isNaN(original.getTime())) return null;
    // the identity is the ORIGINAL start; look a month either side in case the occurrence was moved
    const win = { from: new Date(original.getTime() - 30 * DAY), to: new Date(original.getTime() + 30 * DAY) };
    const { occs } = await collect(house, who, win, tz);
    const hit = occs.find((x) => x.occ.eventId === Number(m[1]) && x.occ.originalStart.getTime() === original.getTime());
    return hit ? eventTrip(hit.occ, house, who, hit.rsvps) : null;
  }
  return null;
}

