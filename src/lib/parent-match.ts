import { suggestExpansionLinks } from "./expansions";

export interface BaseOption {
  id: number;
  name: string;
  bggId?: number | null;
}

/** Case-insensitive substring matches, prefix matches first, then alphabetical; at most `max`. */
export function rankBases<B extends BaseOption>(bases: B[], query: string, max = 8): B[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits = bases.filter((b) => b.name.toLowerCase().includes(q));
  const score = (b: B) => (b.name.toLowerCase().startsWith(q) ? 0 : 1);
  return hits.sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name)).slice(0, max);
}

/** The base whose name equals the typed text (case-insensitive), only when exactly one does. */
export function exactBase<B extends BaseOption>(bases: B[], query: string): B | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const hits = bases.filter((b) => b.name.trim().toLowerCase() === q);
  return hits.length === 1 ? hits[0] : null;
}

/** "Wingspan: Oceania Expansion" -> the Wingspan base (same name-prefix rules as "Find expansions"). */
export function suggestBase<B extends BaseOption>(name: string, bases: B[]): B | null {
  if (name.trim().length < 4) return null;
  const SELF = -1;
  const games = [{ id: SELF, name, parentGameId: null, isExpansion: false }, ...bases.map((b) => ({ id: b.id, name: b.name, parentGameId: null, isExpansion: false }))];
  const hit = suggestExpansionLinks(games).find((s) => s.gameId === SELF);
  return hit ? (bases.find((b) => b.id === hit.parentId) ?? null) : null;
}

/** BGG gave us the base games' ids: the first one that is in the library, else none. */
export function baseFromBgg<B extends BaseOption>(bases: B[], baseBggIds: number[]): B | null {
  for (const id of baseBggIds) {
    const hit = bases.find((b) => b.bggId === id);
    if (hit) return hit;
  }
  return null;
}
