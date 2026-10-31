import Link from "next/link";
import { BggCredit, Bookshelf, playersLabel } from "@/components/Bookshelf";
import { GameBox } from "@/components/GameBox";
import { PalaceCalendar } from "@/components/PalaceCalendar";
import { requireUserPage } from "@/lib/authz";
import { loadPalaceInput, monthRange } from "@/lib/palace-data";
import { ensureSettings } from "@/lib/data";
import { buildVisitorView } from "@/lib/visitor";
import { dayKey } from "@/lib/time";

export const metadata = { title: "Welcome · Game Palace" };

/** Read-only, privacy-filtered view. Everything rendered here comes from buildVisitorView(). */
export default async function Welcome({ searchParams }: { searchParams: Promise<{ view?: string; m?: string; game?: string }> }) {
  const user = await requireUserPage();
  const sp = await searchParams;
  const tz = (await ensureSettings()).timezone;
  const today = dayKey(new Date(), tz);
  const month = sp.m && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : today.slice(0, 7);
  const { input, games } = await loadPalaceInput(monthRange(month, tz));
  const data = buildVisitorView({ ...input, games });
  const view = sp.view === "agenda" ? "agenda" : "month";
  const selected = sp.game ? data.games.find((g) => g.id === Number(sp.game)) : undefined;
  const sorted = [...data.games].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-semibold text-walnut">Welcome, {user.name.split(" ")[0]}</h1>
        <p className="mt-1 text-sm text-muted">Here&apos;s what&apos;s happening at the Game Palace. Requests and RSVPs are coming soon.</p>
      </div>
      <section aria-label="Calendar">
        <PalaceCalendar items={data.items} month={month} view={view} today={today} basePath="/welcome" />
      </section>
      <section aria-label="Game library" id="library">
        <h2 className="mb-3 text-xl font-semibold text-walnut">The game shelf</h2>
        {selected && (
          <aside className="card mb-4 flex gap-4 p-4" data-testid="game-panel">
            <div className="w-24 shrink-0">
              <GameBox name={selected.name} kind={selected.kind} imageUrl={selected.imageUrl} players={playersLabel(selected)} />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-walnut">{selected.name}</h3>
              <p className="text-sm text-muted">
                {[playersLabel(selected) && `👥 ${playersLabel(selected)}`, selected.playTimeMinutes && `⏱ ${selected.playTimeMinutes} min`, selected.complexity && `🧠 ${selected.complexity}/5`].filter(Boolean).join(" · ")}
              </p>
              {selected.tags.length > 0 && <p className="mt-1 text-xs text-brand">{selected.tags.join(" · ")}</p>}
              {selected.description && <p className="mt-2 text-sm">{selected.description}</p>}
              <Link className="btn btn-sm mt-3" href="/welcome#library">Close</Link>
            </div>
          </aside>
        )}
        {sorted.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">The shelf is empty for now.</p>
        ) : (
          <Bookshelf games={sorted} hrefFor={(id) => `/welcome?game=${id}#library`} selectedId={selected?.id} />
        )}
        {data.poweredByBgg && <BggCredit />}
      </section>
    </div>
  );
}
