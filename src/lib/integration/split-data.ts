import { loadHouse } from "@/lib/data";
import { eventTripId, getTripForUser, type Trip } from "./trips";
import { guestRowsOf } from "@/lib/stay-guests";
import { dayKey, shiftDayKey } from "@/lib/time";
import { staysPresent } from "@/lib/meals";
import { buildSplitLink, splitHrefFor, tallyVisibleFor, type SplitInput, type SplitKind } from "./split-link";

type Viewer = { id: number; role: string; tallyAccess?: boolean | null };

/** People on a trip as the link wants them: account ids, and names for guests without an account. "Maybe" RSVPs are left out. */
function peopleOf(trip: Trip): Pick<SplitInput, "people" | "names"> {
  const firm = trip.people.filter((p) => !p.rsvp);
  return { people: firm.filter((p) => p.gpUserId != null).map((p) => p.gpUserId as string), names: firm.filter((p) => p.gpUserId == null).map((p) => p.name) };
}

const fromTrip = (trip: Trip, kind: SplitKind, id: string, over: Partial<SplitInput> = {}): SplitInput => ({ kind, id, occasion: trip.title, date: trip.localDate, ...peopleOf(trip), ...over });

/** A stay: its guests. Admins any approved stay; visitors only their own. */
export async function stayLink(user: Viewer, stayId: number): Promise<string | null> {
  const base = tallyVisibleFor(user);
  if (!base) return null;
  const trip = await getTripForUser(user.id, "stay", String(stayId));
  return trip ? buildSplitLink(base, fromTrip(trip, "stay", trip.id)) : null;
}

/** One event occurrence: everyone who RSVP'd yes (and the hosts). Only where the person can see that occurrence. */
export async function eventLink(user: Viewer, eventId: number, originalStart: Date): Promise<string | null> {
  const base = tallyVisibleFor(user);
  if (!base || Number.isNaN(originalStart.getTime())) return null;
  const id = eventTripId({ eventId, originalStart });
  const trip = await getTripForUser(user.id, "event", id);
  return trip ? buildSplitLink(base, fromTrip(trip, "event", trip.id)) : null;
}

/** A scheduled poll: the poll's title, the event it created for the date and guests. */
export async function pollLink(user: Viewer, poll: { id: number; title: string; resultEventId: number | null }): Promise<string | null> {
  const base = tallyVisibleFor(user);
  if (!base || poll.resultEventId == null) return null;
  const house = await loadHouse();
  const ev = house.events.find((e) => e.id === poll.resultEventId);
  if (!ev) return null;
  const trip = await getTripForUser(user.id, "event", eventTripId({ eventId: ev.id, originalStart: ev.startAt }));
  if (!trip) return null;
  return buildSplitLink(base, fromTrip(trip, "event", trip.id, { occasion: poll.title }));
}

/** A grocery run (admin page): the guests in the house that week plus the hosts. No amount: item costs aren't tracked. */
export async function groceryLink(user: Viewer, weekStart: string, amount?: number | null): Promise<string | null> {
  const base = tallyVisibleFor(user);
  if (!base) return null;
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const people = new Set<string>();
  const names = new Set<string>();
  for (const u of house.users) if (u.role === "admin" && !u.disabled) people.add(String(u.id));
  const weekDays = Array.from({ length: 7 }, (_, i) => shiftDayKey(weekStart, i));
  const seen = new Set<number>();
  const inHouse = house.stays.map((x) => ({ ...x, inHouse: !x.staysElsewhere && (x.roomId == null || house.roomById.get(x.roomId)?.kind !== "external") }));
  for (const day of weekDays) {
    for (const s of staysPresent(day, tz, inHouse)) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      for (const g of guestRowsOf(s)) {
        if (g.userId != null) people.add(String(g.userId));
        else if (g.guestName) names.add(g.guestName);
      }
    }
  }
  return buildSplitLink(base, { kind: "grocery", id: weekStart, occasion: `Groceries · week of ${weekStart}`, date: weekStart, amount, people: [...people], names: [...names] });
}

/** Everything else (supply restock, a chore with a cost): the admin only. */
export function adminOnlyLink(user: Viewer, kind: SplitKind, id: string | number, occasion: string, date: string | null, amount?: number | string | null): string | null {
  const gpId = kind === "restock" && date ? `${id}-${date}` : id;
  return splitHrefFor(user, { kind, id: gpId, occasion, date, amount, people: [user.id] });
}

export const todayKey = (tz: string) => dayKey(new Date(), tz);
