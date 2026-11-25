import { queryNotes, cleanText } from "./brain";
import type { GuideVisibility } from "./guide";
import { loadAllowedVisibilities, loadGuide } from "./portal-data";
import type { SessionUser } from "./authz";

type Viewer = Pick<SessionUser, "id" | "role" | "name">;

export interface KnowledgeNote { id: number; title: string | null; body: string; updatedAt: Date }

/** The audiences this viewer may read. A visitor can NEVER get admins_only, whatever the caller passes. */
async function audiences(viewer: Viewer, now: Date): Promise<GuideVisibility[]> {
  const allowed = await loadAllowedVisibilities(viewer, now);
  return viewer.role === "admin" ? allowed : allowed.filter((v) => v !== "admins_only");
}

/** Notes this person may see (same rule as guide sections: allowedVisibilities). Never archived notes. */
export async function loadExposedNotes(viewer: Viewer, now: Date, opts: { q?: string; limit?: number } = {}): Promise<KnowledgeNote[]> {
  const allowed = await audiences(viewer, now);
  if (!allowed.length) return [];
  const rows = await queryNotes({ allowed, q: opts.q, limit: opts.limit ?? 100, archived: "no" });
  return rows.map((n) => ({ id: n.id, title: n.title, body: n.body, updatedAt: n.updatedAt }));
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
/** "Wi-Fi" and "wifi" are the same word to a person. */
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Guide sections + notes this person may read that match a question. Used by the assistant's search_knowledge tool. */
export async function searchKnowledge(viewer: Viewer, now: Date, query: string, limit = 5) {
  const q = cleanText(query, 200).trim();
  const terms = [...new Set(words(q))];
  const sections = (await loadGuide(viewer, now))
    .map((s) => {
      const title = s.title.toLowerCase(), body = s.body.toLowerCase(), st = squash(s.title), sb = squash(s.body);
      const score = terms.reduce((n, w) => n + (title.includes(w) || st.includes(w) ? 3 : 0) + (body.includes(w) || sb.includes(w) ? 1 : 0), 0);
      return { s, score };
    })
    .filter((x) => !terms.length || x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ s }) => ({ source: "house guide", title: s.title, text: s.body.slice(0, 2000) }));
  const notes = (await loadExposedNotes(viewer, now, { q, limit })).map((n) => ({ source: "note from the hosts", id: n.id, title: n.title, text: n.body.slice(0, 2000) }));
  return { query: q, results: [...sections, ...notes].slice(0, limit * 2) };
}

/** Short index for the system prompt: guide section titles and note titles this person may see (at most `cap` entries). */
export async function knowledgeIndex(viewer: Viewer, now: Date, cap = 50): Promise<{ sections: string[]; notes: string[] }> {
  const sections = (await loadGuide(viewer, now)).map((s) => s.title);
  const notes = (await loadExposedNotes(viewer, now, { limit: cap })).map((n) => n.title || n.body.split("\n")[0].slice(0, 60));
  return { sections: sections.slice(0, cap), notes: notes.slice(0, Math.max(0, cap - Math.min(sections.length, cap))) };
}
