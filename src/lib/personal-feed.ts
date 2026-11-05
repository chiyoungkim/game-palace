import type { House, User } from "./data";
import { eventOccurrenceUid, type IcsEvent } from "./ics";
import { publicOccurrences } from "./portal-data";
import type { RsvpRow } from "./portal";
import { hasGuest } from "./stay-guests";

/**
 * A user's personal calendar: their own approved stays, events they RSVP'd yes/maybe to, and (optionally) all public
 * Palace events. Never includes other people's stays, notes, or private events.
 */
export function buildPersonalFeed(user: Pick<User, "id" | "calendarIncludePublicEvents">, house: House, rsvps: RsvpRow[], now: Date): IcsEvent[] {
  const items: IcsEvent[] = [];
  for (const s of house.stays) {
    if (s.status !== "approved" || !hasGuest(s, user.id)) continue;
    const room = s.roomId ? house.roomById.get(s.roomId) : undefined;
    const place = room ? (room.kind === "external" ? room.locationLabel?.trim() || room.name : "The Palace") : "The Palace";
    items.push({ uid: `guest-stay-${s.id}`, summary: `Stay: ${place}`, start: s.arriveAt, end: s.departAt, location: place, stamp: s.updatedAt });
  }
  const occs = publicOccurrences(house, new Date(now.getTime() - 14 * 86400_000), new Date(now.getTime() + 183 * 86400_000));
  const mine = new Map(rsvps.filter((r) => r.userId === user.id).map((r) => [`${r.eventId}@${r.occurrenceStart.getTime()}`, r.rsvp]));
  for (const o of occs) {
    const r = mine.get(`${o.eventId}@${o.originalStart.getTime()}`);
    const going = r === "yes" || r === "maybe";
    if (!going && !user.calendarIncludePublicEvents) continue;
    if (r === "no") continue;
    items.push({ uid: eventOccurrenceUid(o.eventId, o.originalStart), summary: `${r === "maybe" ? "(Maybe) " : ""}${o.title}`, start: o.startAt, end: o.endAt });
  }
  return items;
}
