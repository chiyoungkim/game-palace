import { expansionColors } from "@/lib/expansions";
import { hueOf } from "@/lib/format";

const KIND_LABEL = { board: "Board game", mtg_deck: "MTG deck", video: "Video game", other: "Game" } as const;

/** A game box: the box image if there is one, otherwise a generated cover coloured from the name. */
export function GameBox({ name, kind, imageUrl, players, tintOf }: { name: string; kind: keyof typeof KIND_LABEL; imageUrl?: string | null; players?: string; /** expansion tiles take a lighter tint of their base game's colour */ tintOf?: string }) {
  if (imageUrl) {
    return (
      <span className="game-box bg-[#222]" title={name}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageUrl} alt={name} loading="lazy" />
      </span>
    );
  }
  const h = hueOf(tintOf ?? name);
  const [c1, c2] = tintOf ? expansionColors(h) : [`hsl(${h} 58% 40%)`, `hsl(${(h + 35) % 360} 62% 24%)`];
  return (
    <span
      className="game-box"
      title={name}
      style={{ background: `linear-gradient(155deg, ${c1}, ${c2})` }}
    >
      <span className="spine">
        <small>{KIND_LABEL[kind]}</small>
        <b>{name}</b>
        <small>{players ?? ""}</small>
      </span>
    </span>
  );
}
