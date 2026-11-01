export interface ShelfLike {
  id: number;
  name: string;
  parentGameId: number | null;
  isExpansion: boolean;
  minPlayers: number | null;
  maxPlayers: number | null;
}

export interface ShelfGroup<G extends ShelfLike> {
  game: G;
  expansions: G[];
}

/** Top-level shelf items: bases (with their expansions) and orphan expansions. Sorted by name. */
export function groupShelf<G extends ShelfLike>(games: G[]): ShelfGroup<G>[] {
  const byId = new Map(games.map((g) => [g.id, g]));
  const kids = new Map<number, G[]>();
  const top: G[] = [];
  for (const g of games) {
    const p = g.parentGameId != null && g.parentGameId !== g.id ? byId.get(g.parentGameId) : undefined;
    // an expansion of an expansion is shown as top level rather than nesting twice
    if (p && p.parentGameId == null) kids.set(p.id, [...(kids.get(p.id) ?? []), g]);
    else top.push(g);
  }
  const byName = (a: G, b: G) => a.name.localeCompare(b.name);
  return top.sort(byName).map((g) => ({ game: g, expansions: (kids.get(g.id) ?? []).sort(byName) }));
}

/** A group supports n players if the base OR any expansion does. */
export function groupSupportsPlayers<G extends ShelfLike>(group: ShelfGroup<G>, n: number): boolean {
  return [group.game, ...group.expansions].some((g) => (g.minPlayers ?? 1) <= n && (g.maxPlayers ?? 99) >= n);
}

export function combinedPlayers(base: Pick<ShelfLike, "minPlayers" | "maxPlayers">, exps: Pick<ShelfLike, "minPlayers" | "maxPlayers">[]) {
  const maxes = [base.maxPlayers, ...exps.map((e) => e.maxPlayers)].filter((x): x is number => x != null);
  const mins = [base.minPlayers, ...exps.map((e) => e.minPlayers)].filter((x): x is number => x != null);
  return { min: mins.length ? Math.min(...mins) : null, baseMax: base.maxPlayers, max: maxes.length ? Math.max(...maxes) : null };
}

/** "2–4 players, up to 6 with expansions" (or just "2–4 players"). */
export function playersSummary(base: Pick<ShelfLike, "minPlayers" | "maxPlayers">, exps: Pick<ShelfLike, "minPlayers" | "maxPlayers">[]): string {
  const c = combinedPlayers(base, exps);
  const range = base.minPlayers && base.maxPlayers ? (base.minPlayers === base.maxPlayers ? `${base.minPlayers}` : `${base.minPlayers}–${base.maxPlayers}`) : base.minPlayers ? `${base.minPlayers}+` : base.maxPlayers ? `up to ${base.maxPlayers}` : "";
  if (!range) return c.max ? `up to ${c.max} players with expansions` : "";
  const extra = c.max != null && base.maxPlayers != null && c.max > base.maxPlayers ? `, up to ${c.max} with expansions` : "";
  return `${range} players${extra}`;
}

/** Lighter tint of the base hue for expansion tiles. */
export const expansionColors = (hue: number) => [`hsl(${hue} 45% 62%)`, `hsl(${(hue + 35) % 360} 48% 42%)`] as const;

export interface LinkSuggestion {
  gameId: number;
  parentId: number;
  reason: string;
}

const SEP = /^\s*[:\-–—]\s*(.+)$/;

/**
 * Name-prefix matcher for the "Find expansions" helper:
 *  "Wingspan: European Expansion" → Wingspan, "Base – Expansion" → Base, "Base Expansion" → Base ("expansion"-like suffix required without a separator).
 * The longest matching base name wins. Already-linked games are skipped.
 */
export function suggestExpansionLinks(games: { id: number; name: string; parentGameId: number | null; isExpansion: boolean }[]): LinkSuggestion[] {
  const out: LinkSuggestion[] = [];
  for (const g of games) {
    if (g.parentGameId != null) continue;
    const gl = g.name.trim().toLowerCase();
    let best: { id: number; len: number; reason: string } | null = null;
    for (const b of games) {
      if (b.id === g.id || b.isExpansion || b.name.trim().length < 3) continue;
      const bl = b.name.trim().toLowerCase();
      if (!gl.startsWith(bl) || gl.length <= bl.length) continue;
      const rest = g.name.trim().slice(bl.length);
      let reason: string | null = null;
      if (SEP.test(rest)) reason = `starts with “${b.name}” + separator`;
      else if (/^\s+\S/.test(rest) && (g.isExpansion || /\b(expansion|extension|promo|pack|scenario|campaign)s?\b/i.test(rest))) reason = `“${b.name}” + expansion wording`;
      if (reason && (!best || bl.length > best.len)) best = { id: b.id, len: bl.length, reason };
    }
    if (best) out.push({ gameId: g.id, parentId: best.id, reason: best.reason });
  }
  return out;
}

/** BGG thing data: inbound expansion links point at the base games. */
export function bggBaseOf(expansionLinks: { id: number; inbound: boolean }[], knownBggIds: Set<number>): number | null {
  const hit = expansionLinks.find((l) => l.inbound && knownBggIds.has(l.id));
  return hit ? hit.id : null;
}

/** Import linking: find each expansion row's base by bggId first, then by exact (case-insensitive) name. */
export function resolveParents(
  rows: { id: number; expansion: boolean; parentBggId: number | null; parentName: string | null }[],
  all: { id: number; bggId: number | null; name: string; isExpansion: boolean }[],
): { id: number; parentId: number }[] {
  const out: { id: number; parentId: number }[] = [];
  for (const r of rows) {
    if (!r.expansion || (r.parentBggId == null && !r.parentName)) continue;
    const base =
      (r.parentBggId != null ? all.find((g) => g.bggId === r.parentBggId && g.id !== r.id && !g.isExpansion) : undefined) ??
      (r.parentName ? all.find((g) => g.id !== r.id && !g.isExpansion && g.name.trim().toLowerCase() === r.parentName!.trim().toLowerCase()) : undefined);
    if (base) out.push({ id: r.id, parentId: base.id });
  }
  return out;
}
