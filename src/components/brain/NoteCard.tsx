"use client";

import { Archive, ArchiveRestore, Pencil, Pin, PinOff, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteNote, saveNote, suggestNoteTags } from "@/app/actions/brain";
import { NoteText } from "@/components/NoteText";
import { TagInput, type TagCount } from "@/components/TagInput";
import { VisibilityPick } from "@/components/VisibilityPick";
import type { NoteRow } from "@/lib/brain";
import type { GuideVisibility } from "@/lib/guide";

export interface NoteView extends NoteRow { updatedLabel: string }

/** One note: view, inline edit, pin, archive/restore, delete (with confirm), who can see it, and AI tag suggestions. */
export function NoteCard({ note, selected, onSelect, tags, aiOn, tagHref }: { note: NoteView; selected: boolean; onSelect: (on: boolean) => void; tags: TagCount[]; aiOn: boolean; tagHref: (tag: string) => string }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(note.title ?? "");
  const [body, setBody] = useState(note.body);
  const [noteTags, setNoteTags] = useState(note.tags);
  const [vis, setVis] = useState<GuideVisibility>(note.visibility);
  const [suggest, setSuggest] = useState<{ tags: string[]; fresh: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const archived = note.archivedAt != null;

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setErr(r.error ?? "Something went wrong.");
      else after?.();
    });
  };
  const save = () => run(() => saveNote(note.id, { title: title.trim() || null, body, tags: noteTags }), () => setEditing(false));
  const addSuggested = (t: string) => {
    const next = [...new Set([...noteTags, t])];
    setNoteTags(next);
    setSuggest((s) => (s ? { ...s, tags: s.tags.filter((x) => x !== t) } : s));
    run(() => saveNote(note.id, { tags: next }));
  };

  return (
    <article className={`card mb-4 break-inside-avoid p-3 sm:p-4 ${selected ? "ring-2 ring-brand/60" : ""} ${archived ? "opacity-80" : ""} ${pending ? "opacity-70" : ""}`} data-testid="note-card" data-note-id={note.id}>
      <div className="mb-2 flex items-center gap-2">
        <input type="checkbox" className="size-4 shrink-0" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select note ${note.title ?? note.body.slice(0, 30)}`} data-testid="note-select" />
        <VisibilityPick value={vis} disabled={pending} onChange={(v) => { const prev = vis; setVis(v); run(async () => { const r = await saveNote(note.id, { visibility: v }); if (!r.ok) setVis(prev); return r; }); }} />
        <span className="ml-auto flex items-center gap-1">
          <button type="button" className="btn btn-sm size-8 px-0" aria-label={note.pinned ? "Unpin" : "Pin"} aria-pressed={note.pinned} title={note.pinned ? "Unpin" : "Pin"} disabled={pending} onClick={() => run(() => saveNote(note.id, { pinned: !note.pinned }))} data-testid="note-pin">
            {note.pinned ? <PinOff size={14} aria-hidden /> : <Pin size={14} aria-hidden />}
          </button>
        </span>
      </div>

      {editing ? (
        <div className="space-y-2">
          <input className="input" value={title} placeholder="Title (optional)" maxLength={160} onChange={(e) => setTitle(e.target.value)} aria-label="Title" data-testid="edit-title" />
          <textarea className="input min-h-28 resize-y" value={body} maxLength={20000} onChange={(e) => setBody(e.target.value)} aria-label="Note text" data-testid="edit-body" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }} />
          <TagInput value={noteTags} onChange={setNoteTags} suggestions={tags} />
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={pending || !body.trim()} data-testid="edit-save">Save</button>
            <button type="button" className="btn btn-sm" onClick={() => { setEditing(false); setTitle(note.title ?? ""); setBody(note.body); setNoteTags(note.tags); setErr(null); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          {note.title && <h3 className="mb-1 text-base font-semibold text-walnut">{note.title}</h3>}
          <NoteText text={note.body} />
          {noteTags.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Tags">
              {noteTags.map((t) => <li key={t}><Link href={tagHref(t)} className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand hover:bg-brand/20" data-testid="note-tag">#{t}</Link></li>)}
            </ul>
          )}
        </>
      )}

      {suggest && (
        <div className="mt-2 rounded-lg border border-dashed border-brand/40 bg-brand/5 p-2 text-xs" data-testid="tag-suggest">
          {suggest.tags.length === 0 ? <span className="text-muted">No new tags to suggest.</span> : (
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted">Suggested:</span>
              {suggest.tags.map((t) => <button key={t} type="button" className="rounded-full border border-brand/40 bg-white px-2 py-0.5 font-semibold text-brand hover:bg-brand/10" onClick={() => addSuggested(t)} data-testid="suggested-tag">+ #{t}{suggest.fresh.includes(t) ? " (new)" : ""}</button>)}
            </span>
          )}
        </div>
      )}
      {err && <p role="alert" className="mt-2 rounded-lg border border-danger/30 bg-danger/10 px-2 py-1 text-xs text-danger">{err}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-2 text-xs text-muted">
        <span title={note.updatedAt.toString()}>{note.updatedLabel}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {aiOn && !editing && (
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => { setSuggest(null); run(async () => { const r = await suggestNoteTags({ id: note.id }); if (r.ok) setSuggest({ tags: r.tags.filter((t) => !noteTags.includes(t)), fresh: r.fresh }); return r.ok ? { ok: true } : { ok: false, error: r.error }; }); }} data-testid="suggest-tags"><Sparkles size={13} aria-hidden /> Suggest tags</button>
          )}
          {!editing && <button type="button" className="btn btn-sm" onClick={() => setEditing(true)} data-testid="note-edit"><Pencil size={13} aria-hidden /> Edit</button>}
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => run(() => saveNote(note.id, { archived: !archived }))} data-testid="note-archive">
            {archived ? <><ArchiveRestore size={13} aria-hidden /> Restore</> : <><Archive size={13} aria-hidden /> Archive</>}
          </button>
          <button type="button" className="btn btn-danger btn-sm" disabled={pending} aria-label="Delete note" onClick={() => { if (window.confirm("Delete this note for good? This can't be undone.")) run(() => deleteNote(note.id)); }} data-testid="note-delete"><Trash2 size={13} aria-hidden /></button>
        </span>
      </div>
    </article>
  );
}
