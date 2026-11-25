"use client";

import { MessageCircleQuestion } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { bulkNotes, type BulkRequest } from "@/app/actions/brain";
import { TagInput, type TagCount } from "@/components/TagInput";
import { NoteCard, type NoteView } from "./NoteCard";
import { VISIBILITIES, VISIBILITY_LABEL } from "@/lib/brain-shared";

/** The notes (masonry on wide screens), with selection and the bulk bar. */
export function BrainBoard({ notes, tags, aiOn, tagHrefs, archivedTab }: { notes: NoteView[]; tags: TagCount[]; aiOn: boolean; tagHrefs: Record<string, string>; archivedTab: boolean }) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [panel, setPanel] = useState<null | "add" | "remove">(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = useMemo(() => notes.filter((n) => sel.has(n.id)).map((n) => n.id), [notes, sel]);
  const present = useMemo(() => [...new Set(notes.filter((n) => sel.has(n.id)).flatMap((n) => n.tags))].sort(), [notes, sel]);

  const apply = (req: BulkRequest, done?: string) => {
    setMsg(null);
    start(async () => {
      const r = await bulkNotes(ids, req);
      if (!r.ok) { setMsg(r.error); return; }
      setMsg(done ?? `Updated ${r.changed ?? ids.length} note${(r.changed ?? ids.length) === 1 ? "" : "s"}.`);
      setPanel(null);
      if (req.op === "archive" || req.op === "restore" || req.op === "delete") setSel(new Set());
    });
  };

  return (
    <>
      <div className="columns-1 gap-4 md:columns-2 2xl:columns-3" data-testid="note-list">
        {notes.map((n) => (
          <NoteCard key={`${n.id}-${n.updatedAt.getTime()}`} note={n} tags={tags} aiOn={aiOn} selected={sel.has(n.id)} tagHref={(t) => tagHrefs[t] ?? "/brain"} onSelect={(on) => setSel((s) => { const next = new Set(s); if (on) next.add(n.id); else next.delete(n.id); return next; })} />
        ))}
      </div>

      {(ids.length > 0 || msg) && (
        <div className="fixed inset-x-3 bottom-3 z-30 mx-auto max-w-3xl rounded-2xl border border-line bg-card p-3 shadow-2xl md:left-[16.5rem] md:right-6" role="region" aria-label="Bulk actions" data-testid="bulk-bar">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-walnut" data-testid="bulk-count">{ids.length ? `${ids.length} selected` : "Nothing selected"}</span>
            <button type="button" className="link text-xs" onClick={() => setSel(new Set(notes.map((n) => n.id)))}>All {notes.length}</button>
            <button type="button" className="link text-xs" onClick={() => { setSel(new Set()); setPanel(null); setMsg(null); }}>Clear</button>
            {ids.length > 0 && (
              <div className="flex w-full flex-wrap items-center gap-1.5 sm:ml-auto sm:w-auto">
                <button type="button" className="btn btn-sm" aria-expanded={panel === "add"} onClick={() => setPanel(panel === "add" ? null : "add")} data-testid="bulk-add-tag">+ Tag</button>
                <button type="button" className="btn btn-sm" disabled={present.length === 0} aria-expanded={panel === "remove"} onClick={() => setPanel(panel === "remove" ? null : "remove")} data-testid="bulk-remove-tag">− Tag</button>
                <select className="input !min-h-8 !w-auto !py-1 text-xs" aria-label="Change who can see the selected notes" value="" disabled={pending} onChange={(e) => { if (e.target.value) apply({ op: "visibility", visibility: e.target.value }, `Now visible to: ${VISIBILITY_LABEL[e.target.value as keyof typeof VISIBILITY_LABEL]}.`); }} data-testid="bulk-visibility">
                  <option value="">Who can see…</option>
                  {VISIBILITIES.map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
                </select>
                <button type="button" className="btn btn-sm" disabled={pending} onClick={() => apply({ op: archivedTab ? "restore" : "archive" })} data-testid="bulk-archive">{archivedTab ? "Restore" : "Archive"}</button>
                <Link href={`/ask?notes=${ids.slice(0, 20).join(",")}`} className="btn btn-primary btn-sm" data-testid="bulk-ask"><MessageCircleQuestion size={14} aria-hidden /> Ask about these</Link>
              </div>
            )}
          </div>
          {panel === "add" && (
            <div className="mt-2" data-testid="bulk-add-panel">
              <TagInput value={[]} onChange={(t) => t[0] && apply({ op: "add_tag", tag: t[0] }, `Added #${t[0]}.`)} suggestions={tags} placeholder="Type a tag and press Enter" label="Tag to add" />
            </div>
          )}
          {panel === "remove" && (
            <div className="mt-2 flex flex-wrap gap-1.5" data-testid="bulk-remove-panel">
              {present.map((t) => <button key={t} type="button" className="rounded-full border border-brand/40 px-2 py-0.5 text-xs font-semibold text-brand hover:bg-brand/10" onClick={() => apply({ op: "remove_tag", tag: t }, `Removed #${t}.`)}>− #{t}</button>)}
            </div>
          )}
          {msg && <p role="status" className="mt-2 text-xs font-medium text-moss" data-testid="bulk-msg">{msg}</p>}
        </div>
      )}
    </>
  );
}
