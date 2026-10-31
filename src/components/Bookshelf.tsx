import Link from "next/link";
import { GameBox } from "@/components/GameBox";

export interface ShelfGame {
  id: number;
  name: string;
  kind: "board" | "mtg_deck" | "video" | "other";
  imageUrl: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
}

export const playersLabel = (g: Pick<ShelfGame, "minPlayers" | "maxPlayers">) =>
  g.minPlayers && g.maxPlayers ? (g.minPlayers === g.maxPlayers ? `${g.minPlayers}p` : `${g.minPlayers}-${g.maxPlayers}p`) : g.minPlayers ? `${g.minPlayers}+p` : g.maxPlayers ? `≤${g.maxPlayers}p` : "";

/** Wooden bookshelf of game boxes. Presentation only, shared by the admin library and the visitor view. */
export function Bookshelf({ games, hrefFor, selectedId }: { games: ShelfGame[]; hrefFor: (id: number) => string; selectedId?: number }) {
  return (
    <div className="shelf-wrap" data-testid="bookshelf">
      <div className="shelf-grid">
        {games.map((g) => (
          <div key={g.id} className="shelf-cell">
            <Link href={hrefFor(g.id)} aria-label={g.name} className={`block w-full ${selectedId === g.id ? "drop-shadow-[0_0_8px_rgba(255,200,120,.9)]" : ""}`} data-game={g.id}>
              <GameBox name={g.name} kind={g.kind} imageUrl={g.imageUrl} players={playersLabel(g)} />
            </Link>
          </div>
        ))}
      </div>
      <div className="h-3" />
    </div>
  );
}

export function BggCredit() {
  return (
    <p className="mt-3 text-center text-xs text-muted">
      Game data powered by{" "}
      <a className="link" href="https://boardgamegeek.com" target="_blank" rel="noopener noreferrer">BGG</a>
    </p>
  );
}
