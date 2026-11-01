import Link from "next/link";
import { cancelGameRequest } from "@/app/actions/portal";
import { BggCredit, Bookshelf, playersLabel } from "@/components/Bookshelf";
import { ConfirmButton } from "@/components/client";
import { SheetDismiss } from "@/components/SheetDismiss";
import { GameBox } from "@/components/GameBox";
import { GameRequestForm } from "@/components/GameRequestForm";
import { Badge } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { fmtComplexity, fmtRange } from "@/lib/format";
import { loadGuestLibrary } from "@/lib/portal-data";
import { loadPalaceInput } from "@/lib/palace-data";
import { buildVisitorView } from "@/lib/visitor";
import { groupShelf, playersSummary } from "@/lib/expansions";
import { ExpansionList } from "@/components/GamePanelParts";

export const metadata = { title: "Game library · Game Palace" };

export default async function Shelf({ searchParams }: { searchParams: Promise<{ game?: string; maxc?: string }> }) {
  const user = await requireUserPage();
  const sp = await searchParams;
  const lib = await loadGuestLibrary({ id: user.id, role: user.role, name: user.name }, new Date());
  const now = new Date();
  const { input, games } = await loadPalaceInput({ from: now, to: new Date(now.getTime() + 86400_000) });
  const data = buildVisitorView({ ...input, games });
  const groups = groupShelf(data.games);
  const maxc = sp.maxc ? Number(sp.maxc) : null;
  const sorted = groups.filter((g) => !maxc || (g.game.complexity != null && g.game.complexity <= maxc)).map((g) => ({ ...g.game, expansions: g.expansions }));
  const selected = sp.game ? data.games.find((g) => g.id === Number(sp.game)) : undefined;
  const selectedExps = selected ? data.games.filter((g) => g.parentGameId === selected.id) : [];
  const selectedBase = selected?.parentGameId ? data.games.find((g) => g.id === selected.parentGameId) : undefined;
  const players = selectedExps.length > 0 && selected ? playersSummary(selected, selectedExps) : selected ? playersLabel(selected) : "";
  return (
    <div className="relative left-1/2 w-[96vw] -translate-x-1/2 space-y-6 px-1" data-testid="shelf-page">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">Game library</h1>
        <p className="mt-0.5 text-sm text-muted">Tap a game to suggest it or reserve it for a day.</p>
      </div>
      <form action="/shelf" className="flex flex-wrap items-end gap-3" role="search" data-testid="shelf-filters">
        <label className="text-sm"><span className="mb-1 block text-xs text-muted">Max complexity</span>
          <select name="maxc" defaultValue={sp.maxc ?? ""} className="input" data-testid="filter-maxc">
            {[["", "Any"], ["1.5", "up to 1.5"], ["2", "up to 2"], ["2.5", "up to 2.5"], ["3", "up to 3"], ["3.5", "up to 3.5"], ["4", "up to 4"], ["5", "up to 5"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <button className="btn btn-primary">Filter</button>
        {sp.maxc && <Link className="btn" href="/shelf">Clear</Link>}
      </form>
      <div className="game-split" data-has-panel={selected ? "" : undefined}>
      {selected && (
        <aside className="card game-sheet game-sheet-visitor p-4" data-testid="game-panel">
          <SheetDismiss closeHref="/shelf" />
          <div className="flex gap-4">
            <div className="w-24 shrink-0"><GameBox name={selected.name} kind={selected.kind} imageUrl={selected.imageUrl} players={playersLabel(selected)} /></div>
            <div>
              <h2 className="text-lg font-semibold text-walnut">{selected.name}</h2>
              <p className="text-sm text-muted">{[players && `👥 ${players}`, selected.playTimeMinutes && `⏱ ${selected.playTimeMinutes} min`, selected.complexity && `🧠 ${fmtComplexity(selected.complexity)}/5`].filter(Boolean).join(" · ")}</p>
              {selectedBase && <p className="mt-1 text-xs text-plum">Expansion of <Link className="underline" href={`/shelf?game=${selectedBase.id}`}>{selectedBase.name}</Link>. Requests go to the base game.</p>}
              {selected.tags.length > 0 && <p className="mt-1 text-xs text-brand">{selected.tags.join(" · ")}</p>}
              {selected.description && <p className="mt-2 text-sm">{selected.description}</p>}
            </div>
          </div>
          <ExpansionList base={selected.name} expansions={selectedExps.map((e) => ({ ...e, kind: e.kind }))} hrefFor={(id) => `/shelf?game=${id}`} />
          <GameRequestForm
            key={selected.id}
            expansions={selectedExps.map((e) => ({ id: e.id, name: e.name }))}
            gameId={selected.id}
            stays={lib.myStays.map((s) => ({ id: s.id, label: fmtRange(s.arriveAt, s.departAt, lib.tz) }))}
            reserved={lib.reserved.filter((r) => r.gameId === selected.id).map((r) => r.date)}
          />
          <Link className="btn btn-sm mt-3" href="/shelf">Close</Link>
        </aside>
      )}
      <div className="game-main min-w-0 space-y-6">
      {lib.mine.length > 0 && (
        <section id="requests" aria-label="My game requests" data-testid="my-game-requests">
          <h2 className="mb-2 text-lg font-semibold text-walnut">My game requests</h2>
          <ul className="space-y-2">
            {lib.mine.map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="game-request">
                <span>🎲 <b>{r.gameName}</b>{r.expansions.length > 0 ? ` + ${r.expansions.join(", ")}` : ""} · {r.kind === "reserve" ? `reserve ${r.forDate ?? ""}` : "suggestion"} <Badge tone={r.status} />{r.decisionNote ? <span className="ml-1 text-muted">“{r.decisionNote}”</span> : null}</span>
                {(r.status === "pending" || r.status === "approved") && (
                  <form action={cancelGameRequest}>
                    <input type="hidden" name="id" value={r.id} />
                    <ConfirmButton message="Cancel this request?">Cancel</ConfirmButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="The shelf">
        {sorted.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">The shelf is empty for now.</p>
        ) : (
          <Bookshelf games={sorted} hrefFor={(id) => `/shelf?game=${id}`} selectedId={selected?.id} />
        )}
        {data.poweredByBgg && <BggCredit />}
      </section>
      </div>
      </div>
    </div>
  );
}
