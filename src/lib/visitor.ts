import { buildPalaceItems, type PalaceInput, type PalaceItem } from "./palace";

export interface VisitorGame {
  id: number;
  name: string;
  kind: "board" | "mtg_deck" | "video" | "other";
  minPlayers: number | null;
  maxPlayers: number | null;
  playTimeMinutes: number | null;
  complexity: number | null;
  tags: string[];
  description: string | null;
  imageUrl: string | null;
  available: boolean;
}

export interface VisitorView {
  items: Record<string, PalaceItem[]>;
  games: VisitorGame[];
  poweredByBgg: boolean;
}

interface GameRowLike extends VisitorGame {
  bggId: number | null;
  [extra: string]: unknown;
}

/**
 * The ONLY shape of house data a visitor ever receives: a privacy-filtered calendar
 * (no private stays/events, first names only, no availability notes, no links into admin pages)
 * and the library shelf without locations, condition or host notes.
 */
export function buildVisitorView(input: Omit<PalaceInput, "hrefs"> & { games: GameRowLike[] }): VisitorView {
  const { games, ...rest } = input;
  const items = buildPalaceItems({
    ...rest,
    availability: rest.availability.map((a) => ({ id: a.id, kind: a.kind, startAt: a.startAt, endAt: a.endAt, note: null })),
  });
  return {
    items,
    poweredByBgg: games.some((g) => g.bggId != null),
    games: games.map((g) => ({
      id: g.id,
      name: g.name,
      kind: g.kind,
      minPlayers: g.minPlayers,
      maxPlayers: g.maxPlayers,
      playTimeMinutes: g.playTimeMinutes,
      complexity: g.complexity,
      tags: g.tags,
      description: g.description,
      imageUrl: g.imageUrl,
      available: g.available,
    })),
  };
}
