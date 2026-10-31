import { getDb, schema } from "@/db";
import { loadHouse } from "./data";
import type { PalaceInput } from "./palace";

/** Raw (unfiltered!) inputs for the palace calendar. Callers must pass them through buildPalaceItems / buildVisitorView. */
export async function loadPalaceInput(): Promise<{ input: Omit<PalaceInput, "hrefs">; tz: string; games: (typeof schema.games.$inferSelect)[] }> {
  const house = await loadHouse();
  const db = await getDb();
  const [reqs, games] = await Promise.all([db.select().from(schema.gameRequests), db.select().from(schema.games)]);
  const gameById = new Map(games.map((g) => [g.id, g]));
  return {
    tz: house.settings.timezone,
    games,
    input: {
      tz: house.settings.timezone,
      events: house.events,
      stays: house.stays.map((s) => ({
        id: s.id,
        status: s.status,
        visibility: s.visibility,
        arriveAt: s.arriveAt,
        departAt: s.departAt,
        guestName: house.userById.get(s.guestId)?.name ?? "Someone",
        partnerName: s.partnerGuestId ? house.userById.get(s.partnerGuestId)?.name : null,
      })),
      availability: house.availability,
      reservations: reqs.map((r) => ({ id: r.id, gameId: r.gameId, gameName: gameById.get(r.gameId)?.name ?? "A game", kind: r.kind, status: r.status, forDate: r.forDate })),
    },
  };
}
