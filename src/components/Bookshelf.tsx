import Link from "next/link";
import { GameBox } from "@/components/GameBox";
import { StackFan } from "@/components/StackFan";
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

/** "Wingspan: European Expansion" -> "European Expansion" (the base name is redundant on a fanned box). */
export function shortName(name: string, base: string): string {
  const t = name.startsWith(base) ? name.slice(base.length).replace(/^[\s:\-\u2013\u2014]+/, "") : name;
  return (t || name).trim();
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
            <Link href={hrefFor(g.id)} replace={selectedId != null} aria-label={g.name} className={`block w-full ${selectedId === g.id ? "drop-shadow-[0_0_8px_rgba(255,200,120,.9)]" : ""}`} data-game={g.id}>
              {g.expansions && g.expansions.length > 0 ? (
                <StackFan n={g.expansions.length} count={g.expansions.length} selected={selectedId === g.id}>
                  <span className="stack-fan" aria-hidden="true">
                    {g.expansions.map((e, i) => {
                      const [c1, c2] = expansionColors(hueOf(g.name));
                      return (
                        <span key={e.id} className="stack-back" style={{ ["--i" as string]: i, background: e.imageUrl ? "#222" : `linear-gradient(155deg, ${c1}, ${c2})` }} data-expansion={e.id} title={e.name}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {e.imageUrl && <img src={e.imageUrl} alt="" loading="lazy" />}
                          <span className="stack-label" data-testid="stack-label"><span>{shortName(e.name, g.name)}</span></span>
                        </span>
                      );
                    })}
                  </span>
                  <GameBox name={g.name} kind={g.kind} imageUrl={g.imageUrl} players={playersLabel(g)} />
                  <span className="stack-badge" aria-label={`${g.expansions.length} expansion${g.expansions.length === 1 ? "" : "s"}`}>+{g.expansions.length}</span>
                </StackFan>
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
