import type { Warning } from "./types";

export type GameWarningCode = "GAME_ALREADY_RESERVED" | "GAME_PLAYER_COUNT" | "GAME_UNAVAILABLE";

export interface GameLike {
  id: number;
  name?: string;
  minPlayers: number | null;
  maxPlayers: number | null;
  available: boolean;
}

export interface ReservationLike {
  id?: number | null;
  gameId: number;
  forDate: string | null; // yyyy-MM-dd
  status: "pending" | "approved" | "declined" | "cancelled";
  kind: "suggest" | "reserve";
}

export interface GameRequestInput {
  id?: number | null;
  forDate: string | null;
  /** Expected number of players, if known (party size of the stay or event headcount). */
  players: number | null;
}

/**
 * Warnings for a game reservation. Only APPROVED reservations (other than the one
 * being checked) count against it.
 */
export function checkGameRequest(
  game: GameLike,
  request: GameRequestInput,
  reservations: ReservationLike[],
): Warning<GameWarningCode>[] {
  const out: Warning<GameWarningCode>[] = [];
  const name = game.name ?? "This game";

  if (!game.available) {
    out.push({ code: "GAME_UNAVAILABLE", severity: "warn", message: `${name} is marked unavailable.` });
  }

  if (request.forDate) {
    const clash = reservations.some(
      (r) =>
        r.kind === "reserve" &&
        r.status === "approved" &&
        r.gameId === game.id &&
        r.forDate === request.forDate &&
        (request.id == null || r.id == null || r.id !== request.id),
    );
    if (clash) {
      out.push({
        code: "GAME_ALREADY_RESERVED",
        severity: "warn",
        message: `${name} is already reserved for ${request.forDate}.`,
      });
    }
  }

  if (request.players != null) {
    const { minPlayers: min, maxPlayers: max } = game;
    if ((min != null && request.players < min) || (max != null && request.players > max)) {
      const range = min != null && max != null ? `${min}-${max}` : min != null ? `${min}+` : `up to ${max}`;
      out.push({
        code: "GAME_PLAYER_COUNT",
        severity: "warn",
        message: `${name} plays ${range} players but ${request.players} are expected.`,
      });
    }
  }
  return out;
}
