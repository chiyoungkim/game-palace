import { Search } from "lucide-react";
import Link from "next/link";
import { Markdown } from "@/components/Markdown";
import { NoteText } from "@/components/NoteText";
import { Empty } from "@/components/ui";
import { requireUserPage } from "@/lib/authz";
import { cleanText } from "@/lib/brain-shared";
import { loadExposedNotes } from "@/lib/knowledge";
import { loadGuide } from "@/lib/portal-data";

export const metadata = { title: "House guide · Game Palace" };

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Only sections and notes this person may see (one shared audience rule, decided on the server). */
export default async function Guide({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireUserPage();
  const q = cleanText((await searchParams).q, 200).trim();
  const now = new Date();
  const viewer = { id: user.id, role: user.role, name: user.name };
  const [all, notes] = await Promise.all([loadGuide(viewer, now), loadExposedNotes(viewer, now, { q: q || undefined, limit: 100 })]);
  const needle = squash(q);
  const sections = q ? all.filter((s) => squash(`${s.title} ${s.body}`).includes(needle) || q.toLowerCase().split(/\s+/).every((w) => squash(`${s.title} ${s.body}`).includes(squash(w)))) : all;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-walnut sm:text-3xl">House guide</h1>
        <p className="mt-0.5 text-sm text-muted">Wi-Fi, parking, house rules and more. Some sections appear once your stay is approved.</p>
      </div>
      <form action="/guide" role="search" className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search the guide</span>
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input pl-9" type="search" name="q" defaultValue={q} placeholder="Search the guide" maxLength={200} data-testid="guide-search" />
        </label>
        <button className="btn">Search</button>
        {q && <Link className="btn" href="/guide">Clear</Link>}
      </form>
      {sections.length === 0 && notes.length === 0 ? (
        <Empty>{q ? "Nothing matches that search." : "Nothing here yet."}</Empty>
      ) : (
        <>
          {sections.map((s) => (
            <section key={s.id} id={`s${s.id}`} className="card p-4 sm:p-5" data-testid="guide-section">
              <h2 className="mb-2 text-lg font-semibold text-walnut">{s.title}</h2>
              <Markdown source={s.body} />
            </section>
          ))}
          {notes.length > 0 && (
            <section aria-labelledby="from-hosts" className="space-y-3" data-testid="from-the-hosts">
              <h2 id="from-hosts" className="text-lg font-semibold text-walnut">From the hosts</h2>
              <ul className="space-y-3">
                {notes.map((n) => (
                  <li key={n.id} className="card p-4" data-testid="host-note">
                    {n.title && <h3 className="mb-1 font-semibold text-walnut">{n.title}</h3>}
                    <NoteText text={n.body} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
