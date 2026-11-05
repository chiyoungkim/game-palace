import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { partySizeOf } from "@/lib/data";
import { attachGuests } from "@/lib/stay-guests";
import { checkGameRequest } from "@/lib/rules";

/** Warnings for a stored game request (reservation clash, player count, availability). */
export async function warningsForRequest(requestId: number) {
  const db = await getDb();
  const req = (await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, requestId)))[0];
  if (!req) return [];
  const [game] = await db.select().from(schema.games).where(eq(schema.games.id, req.gameId));
  if (!game) return [];
  const all = await db.select().from(schema.gameRequests);
  let players: number | null = null;
  if (req.stayId) {
    const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, req.stayId)).then((r) => attachGuests(r)))[0];
    if (stay) players = partySizeOf(stay);
  } else if (req.eventId) {
    const ev = (await db.select().from(schema.events).where(eq(schema.events.id, req.eventId)))[0];
    players = ev?.expectedHeadcount ?? null;
  }
  if (req.kind === "suggest") return checkGameRequest(game, { id: req.id, forDate: null, players }, all).filter((w) => w.code !== "GAME_ALREADY_RESERVED");
  return checkGameRequest(game, { id: req.id, forDate: req.forDate, players }, all);
}
