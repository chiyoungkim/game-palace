import { getDb, schema } from "@/db";
import { loadHouse, stayPlace } from "./data";
import { guestNamesOf } from "./stay-guests";
import { expandEvents } from "./occurrences";
import type { PalaceInput } from "./palace";

/** Raw (unfiltered!) inputs for the palace calendar. Callers must pass them through buildPalaceItems / buildVisitorView. */
export async function loadPalaceInput(range: { from: Date; to: Date }): Promise<{ input: Omit<PalaceInput, "hrefs">; tz: string; games: (typeof schema.games.$inferSelect)[] }> {
  const house = await loadHouse();
  const db = await getDb();
  const [reqs, games, overrides] = await Promise.all([db.select().from(schema.gameRequests), db.select().from(schema.games), db.select().from(schema.eventOccurrenceOverrides)]);
  const gameById = new Map(games.map((g) => [g.id, g]));
  return {
    tz: house.settings.timezone,
    games,
    input: {
      tz: house.settings.timezone,
      events: expandEvents(house.events, overrides, range, house.settings.timezone).map((o) => ({
        id: o.eventId,
        title: o.title,
        kind: o.event.kind,
        startAt: o.startAt,
        endAt: o.endAt,
        status: o.event.status,
        visibility: o.event.visibility,
        originalStart: o.originalStart,
      })),
      stays: house.stays.map((s) => {
        const where = stayPlace(s.roomId, house.roomById);
        return {
        id: s.id,
        status: s.status,
        visibility: s.visibility,
        arriveAt: s.arriveAt,
        departAt: s.departAt,
        guestName: house.userById.get(s.guestId)?.name ?? "Someone",
        guestNames: guestNamesOf(s, house.userById),
        location: s.roomId ? where.label : null,
        place: where.place,
        };
      }),
      availability: house.availability,
      reservations: reqs.map((r) => ({ id: r.id, gameId: r.gameId, gameName: gameById.get(r.gameId)?.name ?? "A game", kind: r.kind, status: r.status, forDate: r.forDate })),
    },
  };
}

/** Range of days shown for a yyyy-MM month, with a week of slack either side. */
export function monthRange(month: string, tz: string): { from: Date; to: Date } {
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1) - 8 * 86400_000);
  const to = new Date(Date.UTC(y, m, 1) + 8 * 86400_000);
  void tz;
  return { from, to };
}
