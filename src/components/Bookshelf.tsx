import Link from "next/link";
import { GameBox } from "@/components/GameBox";
import { expansionColors } from "@/lib/expansions";
import { hueOf } from "@/lib/format";

export interface ShelfGame {
  id: number;
  name: string;
  kind: "board" | "mtg_deck" | "video" | "other";
  imageUrl: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  expansions?: ShelfGame[];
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
              {g.expansions && g.expansions.length > 0 ? (
                <span className="shelf-stack" data-testid="stack" data-expansions={g.expansions.length}>
                  {g.expansions.slice(0, 3).map((e, i) => (
                    <span key={e.id} className="stack-back" style={{ ["--i" as string]: i, top: -(i + 1) * 5, right: -(i + 1) * 5, width: `${96 - i * 3}%`, background: e.imageUrl ? "#222" : `linear-gradient(155deg, ${expansionColors(hueOf(g.name))[0]}, ${expansionColors(hueOf(g.name))[1]})` }} data-expansion={e.id} title={e.name}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {e.imageUrl && <img src={e.imageUrl} alt="" loading="lazy" />}
                    </span>
                  ))}
                  <GameBox name={g.name} kind={g.kind} imageUrl={g.imageUrl} players={playersLabel(g)} />
                  <span className="stack-badge" aria-label={`${g.expansions.length} expansion${g.expansions.length === 1 ? "" : "s"}`}>+{g.expansions.length}</span>
                </span>
              ) : (
                <GameBox name={g.name} kind={g.kind} imageUrl={g.imageUrl} players={playersLabel(g)} />
              )}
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
