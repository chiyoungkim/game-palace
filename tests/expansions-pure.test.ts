import { describe, expect, it } from "vitest";
import { bggBaseOf, combinedPlayers, groupShelf, groupSupportsPlayers, playersSummary, resolveParents, suggestExpansionLinks } from "@/lib/expansions";

const g = (id: number, name: string, over: Record<string, unknown> = {}) => ({ id, name, parentGameId: null as number | null, isExpansion: false, minPlayers: 2 as number | null, maxPlayers: 4 as number | null, ...over });

describe("name-prefix matcher", () => {
  const games = [g(1, "Wingspan"), g(2, "Wingspan: European Expansion"), g(3, "Catan"), g(4, "Catan – Seafarers"), g(5, "Pandemic Expansion"), g(6, "Pandemic"), g(7, "Catan Junior"), g(8, "Dominion"), g(9, "Dominion Intrigue"), g(10, "Azul")];
  const found = suggestExpansionLinks(games);
  const pairs = found.map((s) => [s.gameId, s.parentId]);
  it("matches colon, dash and 'Expansion' wording", () => {
    expect(pairs).toContainEqual([2, 1]);
    expect(pairs).toContainEqual([4, 3]);
    expect(pairs).toContainEqual([5, 6]);
  });
  it("does not guess when there is no separator or expansion wording", () => {
    expect(pairs.find((p) => p[0] === 7)).toBeUndefined();
    expect(pairs.find((p) => p[0] === 9)).toBeUndefined();
  });
  it("skips already-linked games and prefers the longest base name", () => {
    expect(suggestExpansionLinks([g(1, "Wingspan"), g(2, "Wingspan: Asia", { parentGameId: 1, isExpansion: true })])).toEqual([]);
    const s = suggestExpansionLinks([g(1, "Star"), g(2, "Star Realms"), g(3, "Star Realms: Colony Wars")]);
    expect(s.find((x) => x.gameId === 3)!.parentId).toBe(2);
  });
});

describe("shelf stacking and player filter", () => {
  const games = [g(1, "Wingspan", { maxPlayers: 5 }), g(2, "Wingspan EU", { parentGameId: 1, isExpansion: true, maxPlayers: 6 }), g(3, "Orphan Pack", { isExpansion: true, parentGameId: null }), g(4, "Azul")];
  const groups = groupShelf(games);
  it("only bases and orphan expansions are top level; expansions nest under the base", () => {
    expect(groups.map((x) => x.game.name)).toEqual(["Azul", "Orphan Pack", "Wingspan"]);
    expect(groups.find((x) => x.game.id === 1)!.expansions.map((e) => e.id)).toEqual([2]);
  });
  it("matches a player count when the base OR any expansion supports it", () => {
    const w = groups.find((x) => x.game.id === 1)!;
    expect(groupSupportsPlayers(w, 6)).toBe(true);
    expect(groupSupportsPlayers(w, 7)).toBe(false);
    expect(groupSupportsPlayers(groups.find((x) => x.game.id === 4)!, 6)).toBe(false);
  });
  it("summarizes the combined range", () => {
    expect(combinedPlayers(games[0], [games[1]])).toMatchObject({ min: 2, baseMax: 5, max: 6 });
    expect(playersSummary(g(1, "x", { minPlayers: 2, maxPlayers: 4 }), [g(2, "y", { maxPlayers: 6 })])).toBe("2–4 players, up to 6 with expansions");
    expect(playersSummary(g(1, "x", { minPlayers: 2, maxPlayers: 4 }), [])).toBe("2–4 players");
  });
});

describe("import linking", () => {
  it("bggBaseOf uses inbound expansion links to known games", () => {
    expect(bggBaseOf([{ id: 10, inbound: false }, { id: 20, inbound: true }], new Set([20]))).toBe(20);
    expect(bggBaseOf([{ id: 20, inbound: true }], new Set([99]))).toBeNull();
  });
  it("resolveParents links by bggId first then by exact name, and ignores non-expansions", () => {
    const all = [{ id: 1, bggId: 100, name: "Wingspan", isExpansion: false }, { id: 2, bggId: 200, name: "Catan", isExpansion: false }, { id: 3, bggId: null, name: "x", isExpansion: true }, { id: 4, bggId: null, name: "y", isExpansion: true }, { id: 5, bggId: null, name: "z", isExpansion: false }];
    const out = resolveParents([
      { id: 3, expansion: true, parentBggId: 100, parentName: null },
      { id: 4, expansion: true, parentBggId: null, parentName: "catan" },
      { id: 5, expansion: false, parentBggId: 100, parentName: null },
    ], all);
    expect(out).toEqual([{ id: 3, parentId: 1 }, { id: 4, parentId: 2 }]);
  });
});
