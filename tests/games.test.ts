import { describe, expect, it } from "vitest";
import { checkGameRequest } from "@/lib/rules";

const game = { id: 1, name: "Wingspan", minPlayers: 1, maxPlayers: 5, available: true };
const res = (over = {}) => ({ id: 9, gameId: 1, forDate: "2026-11-12", status: "approved" as const, kind: "reserve" as const, ...over });

describe("checkGameRequest", () => {
  it("clean request has no warnings", () => {
    expect(checkGameRequest(game, { forDate: "2026-11-12", players: 3 }, [])).toEqual([]);
  });
  it("warns when already reserved the same date", () => {
    const w = checkGameRequest(game, { forDate: "2026-11-12", players: null }, [res()]);
    expect(w.map((x) => x.code)).toEqual(["GAME_ALREADY_RESERVED"]);
  });
  it("ignores other dates, other games, pending reservations and itself", () => {
    const w = checkGameRequest(game, { id: 9, forDate: "2026-11-12", players: null }, [
      res({ forDate: "2026-11-13" }),
      res({ gameId: 2, id: 10 }),
      res({ status: "pending", id: 11 }),
      res(),
    ]);
    expect(w).toEqual([]);
  });
  it("warns when players are above max or below min", () => {
    expect(checkGameRequest(game, { forDate: null, players: 6 }, []).map((x) => x.code)).toEqual(["GAME_PLAYER_COUNT"]);
    expect(checkGameRequest({ ...game, minPlayers: 3 }, { forDate: null, players: 2 }, []).map((x) => x.code)).toEqual([
      "GAME_PLAYER_COUNT",
    ]);
  });
  it("no player-count warning when unknown or limits unset", () => {
    expect(checkGameRequest(game, { forDate: null, players: null }, [])).toEqual([]);
    expect(checkGameRequest({ ...game, minPlayers: null, maxPlayers: null }, { forDate: null, players: 40 }, [])).toEqual([]);
  });
  it("warns when game is unavailable", () => {
    expect(checkGameRequest({ ...game, available: false }, { forDate: null, players: null }, []).map((x) => x.code)).toEqual([
      "GAME_UNAVAILABLE",
    ]);
  });
});
