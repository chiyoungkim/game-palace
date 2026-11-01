import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

/**
 * Requests always target the base game. Choosing an expansion redirects to its base (with that expansion ticked);
 * `wanted` ids are kept only if they really are expansions of that base.
 */
export async function resolveGameTarget(gameId: number, wanted: number[]): Promise<{ gameId: number; expansionIds: number[] } | null> {
  const db = await getDb();
  const g = (await db.select().from(schema.games).where(eq(schema.games.id, gameId)))[0];
  if (!g) return null;
  let baseId = g.id;
  const want = new Set(wanted);
  if (g.parentGameId != null) {
    const p = (await db.select().from(schema.games).where(eq(schema.games.id, g.parentGameId)))[0];
    if (p) {
      baseId = p.id;
      want.add(g.id);
    }
  }
  const kids = await db.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.parentGameId, baseId));
  const ok = new Set(kids.map((k) => k.id));
  return { gameId: baseId, expansionIds: [...want].filter((id) => ok.has(id)).sort((a, b) => a - b) };
}
