import { Search } from "lucide-react";
import Link from "next/link";
import { BrainBoard } from "@/components/brain/BrainBoard";
import { BrainCapture } from "@/components/brain/BrainCapture";
import { SavedTabControls } from "@/components/brain/SavedTabControls";
import { Empty, PageHeader, Section } from "@/components/ui";
import { aiEnabled } from "@/lib/ai/config";
import { fmtUsd } from "@/lib/ai/cost";
import { budgetStatus } from "@/lib/ai/usage";
import { recentActions } from "@/lib/assistant/chat";
import { requireAdminPage } from "@/lib/authz";
import { BUILTIN_TABS, cleanText, listTabs, noteCounts, normalizeTags, queryNotes, tabQuery, tagCounts } from "@/lib/brain";
import { ensureSettings } from "@/lib/data";
import { fmt } from "@/lib/time";

export const metadata = { title: "Brain · Game Palace" };

type SP = { q?: string; tab?: string; tag?: string | string[] };

const STATUS_LABEL: Record<string, string> = { executed: "Done", declined: "Cancelled", expired: "Expired", failed: "Failed", pending: "Waiting" };

/** Admin-only notebook: quick capture first, organise later, then think with the assistant. */
export default async function Brain({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const q = cleanText(sp.q, 200).trim();
  const picked = normalizeTags(Array.isArray(sp.tag) ? sp.tag : sp.tag ? [sp.tag] : []);
  const [settings, saved, counts, tags] = await Promise.all([ensureSettings(), listTabs(), noteCounts(), tagCounts()]);
  const tz = settings.timezone;
  const tab = sp.tab && (BUILTIN_TABS.some((t) => t.id === sp.tab) || saved.some((s) => `t${s.id}` === sp.tab)) ? sp.tab : "all";
  const notes = await queryNotes({ ...tabQuery(tab, saved, { q, tags: picked }), limit: 200 });
  const aiOn = aiEnabled();
  const [budget, recent] = await Promise.all([budgetStatus(new Date(), tz), recentActions(8)]);

  const href = (over: { tab?: string; q?: string; tag?: string[] }) => {
    const p = new URLSearchParams();
    const t = over.tab ?? tab;
    const qq = over.q ?? q;
    const tg = over.tag ?? picked;
    if (t !== "all") p.set("tab", t);
    if (qq) p.set("q", qq);
    for (const x of tg) p.append("tag", x);
    const s = p.toString();
    return s ? `/brain?${s}` : "/brain";
  };
  const count: Record<string, number | undefined> = { all: counts.all, untagged: counts.untagged, shared: counts.shared, pinned: counts.pinned, archived: counts.archived };
  const activeSaved = saved.find((s) => `t${s.id}` === tab);
  const topTags = tags.slice(0, 24);
  const tagHrefs = Object.fromEntries(tags.map((t) => [t.tag, href({ tag: picked.includes(t.tag) ? picked : [...picked, t.tag] })]));
  const view = notes.map((n) => ({ ...n, updatedLabel: fmt(n.updatedAt, tz, "MMM d, h:mm a") }));

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-24">
      <PageHeader title="Brain" subtitle="Capture first, organise later, then ask the assistant about it. Only admins see this page; each note says who else can read it." actions={aiOn ? <Link href="/ask" className="btn btn-sm">Ask the house</Link> : undefined} />

      <BrainCapture tags={tags} aiOn={aiOn} />

      <section aria-label="Find and filter" className="space-y-3">
        <form action="/brain" role="search" className="flex gap-2" data-testid="brain-search">
          {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
          {picked.map((t) => <input key={t} type="hidden" name="tag" value={t} />)}
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search notes</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input pl-9" type="search" name="q" defaultValue={q} placeholder='Search notes — words, "exact phrase", -exclude' maxLength={200} data-testid="brain-search-input" />
          </label>
          <button className="btn">Search</button>
          {(q || picked.length > 0) && <Link className="btn" href={href({ q: "", tag: [] })}>Clear</Link>}
        </form>

        <nav aria-label="Tabs" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" data-testid="brain-tabs">
          {BUILTIN_TABS.map((t) => (
            <Link key={t.id} href={href({ tab: t.id })} aria-current={tab === t.id ? "page" : undefined} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium ${tab === t.id ? "border-brand bg-brand text-white" : "border-line bg-card hover:bg-[#f3eadb]"}`} data-testid={`tab-${t.id}`}>
              {t.label}<span className={`text-xs ${tab === t.id ? "text-white/80" : "text-muted"}`}>{count[t.id]}</span>
            </Link>
          ))}
          {saved.map((s) => (
            <Link key={s.id} href={href({ tab: `t${s.id}` })} aria-current={tab === `t${s.id}` ? "page" : undefined} className={`inline-flex shrink-0 items-center rounded-full border px-3 py-1.5 text-sm font-medium ${tab === `t${s.id}` ? "border-plum bg-plum text-white" : "border-plum/30 bg-card text-plum hover:bg-plum/5"}`} data-testid="tab-saved">{s.name}</Link>
          ))}
          <SavedTabControls activeSavedId={activeSaved?.id ?? null} activeSavedName={activeSaved?.name ?? null} canSave={!activeSaved && (!!q || picked.length > 0)} q={q} tags={picked} />
        </nav>

        {topTags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Filter by tag" data-testid="tag-filter">
            {topTags.map((t) => {
              const on = picked.includes(t.tag);
              return (
                <li key={t.tag}>
                  <Link href={href({ tag: on ? picked.filter((x) => x !== t.tag) : [...picked, t.tag] })} aria-pressed={on} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? "border-brand bg-brand text-white" : "border-brand/30 bg-brand/5 text-brand hover:bg-brand/10"}`} data-testid="tag-chip-filter">
                    #{t.tag}<span className={on ? "text-white/80" : "text-muted"}>{t.n}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {(q || picked.length > 0 || activeSaved) && (
          <p className="text-sm text-muted" role="status" data-testid="result-count">{notes.length} note{notes.length === 1 ? "" : "s"}{q ? <> matching “{q}”</> : null}{picked.length ? <> tagged {picked.map((t) => `#${t}`).join(" ")}</> : null}</p>
        )}
      </section>

      {notes.length === 0 ? (
        <Empty>{q || picked.length ? "No notes match. Try fewer words, or clear the filters." : tab === "archived" ? "Nothing archived." : "No notes here yet. Type something above and press Ctrl/⌘+Enter."}</Empty>
      ) : (
        <BrainBoard notes={view} tags={tags} aiOn={aiOn} tagHrefs={tagHrefs} archivedTab={tab === "archived"} />
      )}

      <Section title="Assistant">
        <div className="space-y-3 text-sm">
          {aiOn ? (
            <p data-testid="ai-spend">AI spend this month: <b>{fmtUsd(budget.spentUsd)}</b> of {fmtUsd(budget.budgetUsd)}{budget.exceeded ? <span className="ml-2 font-semibold text-danger">Budget used up. It resets {fmt(budget.resetsOn, tz, "MMMM d")}.</span> : null}</p>
          ) : (
            <p className="text-muted" data-testid="ai-off">Add ANTHROPIC_API_KEY in Vercel to turn this on.</p>
          )}
          <div>
            <h3 className="mb-1 font-semibold text-walnut">Recent assistant actions</h3>
            {recent.length === 0 ? <p className="text-muted">Nothing yet. Changes the assistant proposes (and whether they were confirmed) are listed here.</p> : (
              <ul className="divide-y divide-line" data-testid="recent-actions">
                {recent.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5">
                    <span className={`badge ${a.status === "executed" ? "bg-moss/15 text-moss" : a.status === "failed" ? "bg-danger/15 text-danger" : "bg-muted/15 text-muted"}`}>{STATUS_LABEL[a.status] ?? a.status}</span>
                    <span>{a.summary}</span>
                    <span className="text-xs text-muted">{a.userName} · {fmt(a.createdAt, tz, "MMM d, h:mm a")}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Section>
    </div>
  );
}
