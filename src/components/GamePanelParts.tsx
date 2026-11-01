import Link from "next/link";
import { GameBox } from "@/components/GameBox";
import { playersLabel } from "@/components/Bookshelf";

interface Exp {
  id: number;
  name: string;
  kind: "board" | "mtg_deck" | "video" | "other";
  imageUrl: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  playTimeMinutes: number | null;
  available: boolean;
}

/** "Expansions" list in a game's detail panel: each with its own players/time/image and owned status. */
export function ExpansionList({ base, expansions, hrefFor }: { base: string; expansions: Exp[]; hrefFor: (id: number) => string }) {
  if (expansions.length === 0) return null;
  return (
    <section className="mt-4" aria-label="Expansions" data-testid="expansions">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Expansions ({expansions.length})</h3>
      <ul className="mt-2 space-y-2">
        {expansions.map((e) => (
          <li key={e.id} className="flex items-center gap-3 rounded-lg border border-line p-2" data-testid="expansion">
            <div className="w-10 shrink-0"><GameBox name={e.name} kind={e.kind} imageUrl={e.imageUrl} tintOf={base} /></div>
            <div className="min-w-0 flex-1 text-sm">
              <Link href={hrefFor(e.id)} className="font-medium text-walnut hover:underline">{e.name}</Link>
              <p className="text-xs text-muted">{[playersLabel(e) && `👥 ${playersLabel(e)}`, e.playTimeMinutes && `⏱ ${e.playTimeMinutes} min`].filter(Boolean).join(" · ") || "No details yet"}</p>
            </div>
            <span className={`badge ${e.available ? "bg-moss/15 text-moss" : "bg-danger/15 text-danger"}`}>{e.available ? "owned" : "unavailable"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Optional "with expansions" multi-select for suggestions and reservations. */
export function ExpansionPicks({ expansions }: { expansions: { id: number; name: string }[] }) {
  if (expansions.length === 0) return null;
  return (
    <fieldset className="space-y-1" data-testid="expansion-picks">
      <legend className="text-sm font-medium">With expansions (optional)</legend>
      {expansions.map((e) => (
        <label key={e.id} className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" name="expansionIds" value={e.id} className="size-4 accent-brand" /> {e.name}</label>
      ))}
    </fieldset>
  );
}
