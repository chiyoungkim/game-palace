import { inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { likesLine, type FavoriteLike } from "./likes";

/**
 * ADMIN-ONLY loader. Reads guest_favorites, which must never reach a visitor. Only import this from admin-guarded
 * pages/actions (tests/privacy-notes.test.ts audits who may mention guestFavorites / adminNotes).
 */
export async function loadFavorites(userIds: number[]): Promise<Map<number, (FavoriteLike & { id: number })[]>> {
  const out = new Map<number, (FavoriteLike & { id: number })[]>();
  if (userIds.length === 0) return out;
  const db = await getDb();
  const rows = await db.select().from(schema.guestFavorites).where(inArray(schema.guestFavorites.userId, [...new Set(userIds)])).orderBy(schema.guestFavorites.createdAt, schema.guestFavorites.id);
  for (const r of rows) out.set(r.userId, [...(out.get(r.userId) ?? []), { id: r.id, category: r.category, item: r.item, notes: r.notes }]);
  return out;
}

/** "Alex likes: LaCroix (lime), Takis" for each person who has favorites. */
export async function likesLines(people: { id: number; name: string }[]): Promise<Map<number, string>> {
  const favs = await loadFavorites(people.map((p) => p.id));
  const out = new Map<number, string>();
  for (const p of people) {
    const line = likesLine(p.name, favs.get(p.id) ?? []);
    if (line) out.set(p.id, line);
  }
  return out;
}
