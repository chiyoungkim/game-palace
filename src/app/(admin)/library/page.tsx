import { requireAdminPage } from "@/lib/authz";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { createGameRequest } from "@/app/actions/library";
import { ActionForm, Submit } from "@/components/client";
import { SheetDismiss } from "@/components/SheetDismiss";
import { GameBox } from "@/components/GameBox";
import { BggRefreshPanel } from "@/components/BggRefreshPanel";
import { FillBgg } from "@/components/FillBgg";
import { getBggRefreshStatus } from "@/app/actions/bgg-refresh";
import { BggCredit, Bookshelf, playersLabel } from "@/components/Bookshelf";
import { Badge, Empty, Field, Hidden, LinkButton, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { guestLabel, loadHouse } from "@/lib/data";
import { fmtComplexity, fmtDay } from "@/lib/format";
import { groupShelf, groupSupportsPlayers, playersSummary } from "@/lib/expansions";
import { ExpansionList, ExpansionPicks } from "@/components/GamePanelParts";

export const maxDuration = 60;

const MAXC: [string, string][] = [["", "Any"], ["1.5", "up to 1.5"], ["2", "up to 2"], ["2.5", "up to 2.5"], ["3", "up to 3"], ["3.5", "up to 3.5"], ["4", "up to 4"], ["5", "up to 5"]];

type SP = { maxc?: string; players?: string; time?: string; tag?: string; q?: string; kind?: string; game?: string };

export default async function LibraryPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const db = await getDb();
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const all = await db.select().from(schema.games).orderBy(asc(schema.games.name));
  const requests = await db.select().from(schema.gameRequests);
  const tags = [...new Set(all.flatMap((g) => g.tags))].sort();

  const players = sp.players ? Number(sp.players) : null;
  const time = sp.time ? Number(sp.time) : null;
  const q = sp.q?.trim().toLowerCase();
  const maxc = sp.maxc ? Number(sp.maxc) : null;
  const groups = groupShelf(all).filter((grp) => {
    const members = [grp.game, ...grp.expansions];
    const any = (f: (g: (typeof all)[number]) => boolean) => members.some(f);
    return (
      (!players || groupSupportsPlayers(grp, players)) &&
      (!time || any((g) => (g.playTimeMinutes ?? 0) <= time)) &&
      (!sp.tag || any((g) => g.tags.includes(sp.tag as string))) &&
      (!maxc || (grp.game.complexity != null && grp.game.complexity <= maxc)) &&
      (!sp.kind || grp.game.kind === sp.kind) &&
      (!q || any((g) => g.name.toLowerCase().includes(q)))
    );
  });
  const games = groups.map((grp) => ({ ...grp.game, expansions: grp.expansions }));
  const selected = sp.game ? all.find((g) => g.id === Number(sp.game)) : undefined;
  const selectedExps = selected ? all.filter((g) => g.parentGameId === selected.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const selectedBase = selected?.parentGameId ? all.find((g) => g.id === selected.parentGameId) : undefined;
  const history = selected ? requests.filter((r) => r.gameId === selected.id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()) : [];
  const stays = house.stays.filter((s) => (s.status === "approved" || s.status === "requested") && s.departAt > new Date());
  const keep = (over: Partial<SP>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...over })) if (v) p.set(k, v);
    return `/library?${p.toString()}`;
  };
  const pendingCount = requests.filter((r) => r.status === "pending").length;

  return (
    <>
      <PageHeader
        title="Game library"
        subtitle={`${all.filter((g) => !g.isExpansion).length} games${all.some((g) => g.isExpansion) ? ` + ${all.filter((g) => g.isExpansion).length} expansions` : ""} on the shelves`}
        actions={
          <>
            <Link className="btn" href="/library/requests">Requests{pendingCount ? ` (${pendingCount})` : ""}</Link>
            {process.env.BGG_API_TOKEN && <FillBgg />}
            <Link className="btn" href="/library/expansions">Find expansions</Link>
            <Link className="btn" href="/library/import">Import</Link>
            <LinkButton primary href="/library/new">+ Add game</LinkButton>
          </>
        }
      />

      <BggRefreshPanel initial={await getBggRefreshStatus()} syncCount={all.filter((g) => g.bggSync && g.bggId != null).length} canRun={!!process.env.BGG_API_TOKEN} />

      <form className="card mb-4 grid grid-cols-2 gap-3 p-3 sm:grid-cols-4 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]" action="/library" role="search">
        <Field label="Search" className="col-span-2"><input name="q" defaultValue={sp.q} className="input" placeholder="Name" /></Field>
        <Field label="Players"><input name="players" type="number" min={1} defaultValue={sp.players} className="input" placeholder="e.g. 4" /></Field>
        <Field label="Max complexity">
          <select name="maxc" defaultValue={sp.maxc ?? ""} className="input" data-testid="filter-maxc">
            {MAXC.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Max minutes"><input name="time" type="number" min={5} step={5} defaultValue={sp.time} className="input" placeholder="e.g. 60" /></Field>
        <Field label="Tag">
          <select name="tag" defaultValue={sp.tag ?? ""} className="input">
            <option value="">Any</option>
            {tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        <div className="flex items-end gap-2">
          <button className="btn btn-primary">Filter</button>
          <Link className="btn" href="/library">Clear</Link>
        </div>
      </form>

      <div className="game-split" data-has-panel={selected ? "" : undefined}>
        {selected && (
          <aside className="card game-sheet p-4 sm:p-5" aria-label={`${selected.name} details`} data-testid="game-panel">
            <SheetDismiss closeHref={keep({ game: undefined })} />
            <div className="flex gap-4">
              <div className="w-24 shrink-0 sm:w-28">
                <GameBox name={selected.name} kind={selected.kind} imageUrl={selected.imageUrl} players={playersLabel(selected)} />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-walnut">{selected.name}</h2>
                <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                  {(selectedExps.length > 0 ? playersSummary(selected, selectedExps) : playersLabel(selected)) && <span className="badge bg-muted/15 text-muted" data-testid="players-summary">👥 {selectedExps.length > 0 ? playersSummary(selected, selectedExps) : playersLabel(selected)}</span>}
                  {selected.isExpansion && <span className="badge bg-plum/15 text-plum">expansion{selectedBase ? <> of <Link className="underline" href={keep({ game: String(selectedBase.id) })}>{selectedBase.name}</Link></> : null}</span>}
                  {selected.playTimeMinutes && <span className="badge bg-muted/15 text-muted">⏱ {selected.playTimeMinutes} min</span>}
                  {selected.complexity && <span className="badge bg-muted/15 text-muted">🧠 {fmtComplexity(selected.complexity)}/5</span>}
                  {!selected.available && <Badge tone="low">unavailable</Badge>}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">{selected.tags.map((t) => <span key={t} className="badge bg-brand/10 text-brand">{t}</span>)}</div>
              </div>
            </div>
            {selected.description && <p className="mt-3 text-sm">{selected.description}</p>}
            <p className="mt-2 text-xs text-muted">
              {selected.location ? `📍 ${selected.location}` : ""}{selected.conditionNotes ? ` · ${selected.conditionNotes}` : ""}
            </p>
            <ExpansionList base={selected.name} expansions={selectedExps} hrefFor={(id) => keep({ game: String(id) })} />
            <div className="mt-3 flex flex-wrap gap-2">
              <Link className="btn btn-sm" href={`/library/${selected.id}/edit`}>Edit game</Link>
              <Link className="btn btn-sm" href={keep({ game: undefined })}>Close</Link>
            </div>

            <div className="mt-4 space-y-2">
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">Suggest as an activity</summary>
                <ActionForm action={createGameRequest} className="mt-3 space-y-3" resetOnSuccess>
                  <Hidden name="gameId" value={selected.id} />
                  <Hidden name="kind" value="suggest" />
                  <Field label="On behalf of">
                    <select name="requestedById" className="input" defaultValue={house.users.find((u) => u.role === "admin")?.id ?? ""}>
                      {house.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.role === "admin" ? " (admin)" : ""}</option>)}
                    </select>
                  </Field>
                  <ExpansionPicks expansions={selectedExps} />
                  <Field label="Note"><input name="note" className="input" placeholder="Saturday afternoon?" /></Field>
                  <Submit className="btn btn-primary btn-sm">Add suggestion</Submit>
                </ActionForm>
              </details>
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">Reserve for…</summary>
                <ActionForm action={createGameRequest} className="mt-3 space-y-3" resetOnSuccess>
                  <Hidden name="gameId" value={selected.id} />
                  <Hidden name="kind" value="reserve" />
                  <Field label="On behalf of">
                    <select name="requestedById" className="input" defaultValue={house.users.find((u) => u.role === "admin")?.id ?? ""}>
                      {house.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.role === "admin" ? " (admin)" : ""}</option>)}
                    </select>
                  </Field>
                  <Field label="Date"><input type="date" name="forDate" className="input" /></Field>
                  <Field label="…or a stay" hint="Uses the arrival day if no date is set.">
                    <select name="stayId" className="input" defaultValue="">
                      <option value="">No stay</option>
                      {stays.map((s) => <option key={s.id} value={s.id}>{guestLabel(s, house.userById)} · {fmtDay(s.arriveAt, tz)}</option>)}
                    </select>
                  </Field>
                  <Field label="Event">
                    <select name="eventId" className="input" defaultValue="">
                      <option value="">No event</option>
                      {house.events.filter((e) => e.status !== "cancelled").map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                    </select>
                  </Field>
                  <ExpansionPicks expansions={selectedExps} />
                  <Field label="Note"><input name="note" className="input" /></Field>
                  <Submit className="btn btn-primary btn-sm">Request reservation</Submit>
                </ActionForm>
              </details>
            </div>

            <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-muted">Request history</h3>
            {history.length === 0 ? (
              <p className="mt-1 text-sm text-muted">No requests yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line text-sm">
                {history.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span>{r.kind === "reserve" ? "Reserve" : "Suggest"}{r.forDate ? ` · ${r.forDate}` : ""} · {house.userById.get(r.requestedById)?.name}</span>
                    <Badge tone={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}

        <div className="game-main min-w-0">
          {games.length === 0 ? (
            <Empty>No games match. {all.length === 0 ? "Add your first game!" : "Try clearing the filters."}</Empty>
          ) : (
            <>
              <Bookshelf games={games} hrefFor={(id) => keep({ game: String(id) })} selectedId={selected?.id} />
              {all.some((g) => g.bggId != null) && <BggCredit />}
            </>
          )}
        </div>
      </div>
    </>
  );
}
