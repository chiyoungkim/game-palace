import { DETAILS_GRACE_MS } from "./room-access";

/** Pure, privacy-critical builders for the guest portal. Everything a visitor sees about OTHER people goes through here. */

const first = (n: string | undefined | null) => (n ?? "Someone").trim().split(/\s+/)[0] || "Someone";

export interface PStay {
  id: number;
  guestId: number;
  partnerGuestId: number | null;
  status: string;
  visibility: string;
  arriveAt: Date;
  departAt: Date;
  roomId: number | null;
  staysElsewhere?: boolean;
}
export interface PRoomLabel {
  id: number;
  name: string;
  kind: "house" | "external";
  locationLabel: string | null;
}

export const placeLabel = (roomId: number | null, rooms: Map<number, PRoomLabel>): { label: string; external: boolean } => {
  const r = roomId ? rooms.get(roomId) : undefined;
  if (!r) return { label: "At the Palace", external: false };
  if (r.kind === "external") return { label: r.locationLabel?.trim() || r.name, external: true };
  return { label: "At the Palace", external: false }; // other people's house room is never named
};

export interface Around {
  names: string;
  arriveAt: Date;
  departAt: Date;
  place: string;
  external: boolean;
  mine: boolean;
}

/**
 * Approved PUBLIC stays overlapping [from, to), first names and a public place label only.
 * Private stays, requested stays and room names never appear.
 */
export function publicStaysBetween(viewerId: number, stays: PStay[], names: Map<number, string>, rooms: Map<number, PRoomLabel>, from: Date, to: Date): Around[] {
  return stays
    .filter((s) => s.status === "approved" && s.visibility === "public" && s.arriveAt < to && s.departAt > from)
    .sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime())
    .map((s) => {
      const pl = placeLabel(s.roomId, rooms);
      return {
        names: [first(names.get(s.guestId)), s.partnerGuestId ? first(names.get(s.partnerGuestId)) : null].filter(Boolean).join(" & "),
        arriveAt: s.arriveAt,
        departAt: s.departAt,
        place: pl.label,
        external: pl.external,
        mine: s.guestId === viewerId || s.partnerGuestId === viewerId,
      };
    });
}

/** Others around during one of the viewer's stays (excludes the viewer's own party). */
export function othersAround(viewerId: number, mine: PStay, stays: PStay[], names: Map<number, string>, rooms: Map<number, PRoomLabel>): Around[] {
  return publicStaysBetween(viewerId, stays.filter((s) => s.id !== mine.id), names, rooms, mine.arriveAt, mine.departAt).filter((a) => !a.mine);
}

export interface RsvpRow {
  eventId: number;
  userId: number;
  occurrenceStart: Date;
  rsvp: "yes" | "maybe" | "no";
}
export interface RsvpSummary {
  mine: "yes" | "maybe" | "no" | null;
  yes: string[];
  maybe: string[];
  yesCount: number;
  maybeCount: number;
}

/** Who is going to one occurrence. First names only; "no" answers are never listed. */
export function rsvpSummary(rows: RsvpRow[], viewerId: number, eventId: number, occurrenceStart: Date, names: Map<number, string>, activeUsers?: Set<number>): RsvpSummary {
  const mine = rows.filter((r) => r.eventId === eventId && r.occurrenceStart.getTime() === occurrenceStart.getTime());
  const listed = mine.filter((r) => !activeUsers || activeUsers.has(r.userId));
  const nm = (r: RsvpRow) => (r.userId === viewerId ? "You" : first(names.get(r.userId)));
  const yes = listed.filter((r) => r.rsvp === "yes").map(nm);
  const maybe = listed.filter((r) => r.rsvp === "maybe").map(nm);
  return { mine: mine.find((r) => r.userId === viewerId)?.rsvp ?? null, yes, maybe, yesCount: yes.length, maybeCount: maybe.length };
}

export interface ReservedDate {
  gameId: number;
  date: string;
}
/** Dates a game is already reserved (approved reserve requests). Never includes who, or which stay. */
export function reservedDates(reqs: { gameId: number; kind: string; status: string; forDate: string | null }[], todayKey: string): ReservedDate[] {
  return reqs
    .filter((r) => r.kind === "reserve" && r.status === "approved" && r.forDate && r.forDate >= todayKey)
    .map((r) => ({ gameId: r.gameId, date: r.forDate as string }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type StayBucket = "upcoming" | "pending" | "past";
/** Which tab of "My stays" a stay belongs in. */
export function stayBucket(s: { status: string; departAt: Date }, now: Date): StayBucket | null {
  if (s.status === "requested") return "pending";
  if (s.status === "approved") return s.departAt.getTime() >= now.getTime() ? "upcoming" : "past";
  return s.status === "cancelled" || s.status === "declined" ? "past" : null;
}

/** Days until arrival (0 when already here or arriving today). */
export function countdownDays(arriveAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((arriveAt.getTime() - now.getTime()) / 86400_000));
}

export { DETAILS_GRACE_MS };

/** Google Calendar "template" link for a stay. */
export function googleCalendarLink(title: string, start: Date, end: Date, details: string, location?: string | null): string {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const p = new URLSearchParams({ action: "TEMPLATE", text: title, dates: `${f(start)}/${f(end)}`, details });
  if (location) p.set("location", location);
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}
