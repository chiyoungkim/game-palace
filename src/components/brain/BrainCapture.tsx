"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { captureNote } from "@/app/actions/brain";
import { TagInput, type TagCount } from "@/components/TagInput";
import { VisibilityPick } from "@/components/VisibilityPick";
import type { GuideVisibility } from "@/lib/guide";

const AUTOTAG_KEY = "gp-brain-autotag";

/** Quick capture at the top of /brain. Ctrl/Cmd+M focuses it from anywhere on the page; Ctrl/Cmd+Enter saves. */
export function BrainCapture({ tags, aiOn }: { tags: TagCount[]; aiOn: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [body, setBody] = useState("");
  const [title, setTitle] = useState("");
  const [showTitle, setShowTitle] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [visibility, setVisibility] = useState<GuideVisibility>("admins_only");
  const [autoTag, setAutoTag] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAutoTag(localStorage.getItem(AUTOTAG_KEY) === "1");
    } catch { /* storage unavailable: the toggle simply starts off */ }
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        box.current?.focus();
        box.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleAuto = (on: boolean) => {
    setAutoTag(on);
    try { localStorage.setItem(AUTOTAG_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  };
  const save = () => {
    if (!body.trim() || pending) return;
    setMsg(null);
    start(async () => {
      const r = await captureNote({ title: title.trim() || null, body, tags: picked, visibility, autoTag: aiOn && autoTag });
      if (!r.ok) { setMsg({ kind: "err", text: r.error }); return; }
      setBody(""); setTitle(""); setPicked([]);
      setMsg({ kind: "ok", text: r.tagged?.length ? `Saved and tagged ${r.tagged.map((t) => `#${t}`).join(" ")}` : "Saved." });
      box.current?.focus();
    });
  };

  return (
    <section className="card p-3 sm:p-4" aria-label="Quick capture" data-testid="brain-capture">
      {showTitle && <input className="input mb-2" placeholder="Title (optional)" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} aria-label="Title" data-testid="capture-title" />}
      <textarea
        ref={box}
        value={body}
        rows={3}
        maxLength={20000}
        aria-label="Capture a note"
        placeholder="Capture a thought… (Ctrl/⌘+M to jump here, Ctrl/⌘+Enter to save)"
        className="input min-h-24 resize-y"
        data-testid="capture-body"
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } }}
      />
      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-start">
        <TagInput value={picked} onChange={setPicked} suggestions={tags} placeholder="Tags (optional)" />
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <VisibilityPick value={visibility} onChange={setVisibility} />
          <button type="button" className="btn btn-primary" onClick={save} disabled={pending || !body.trim()} data-testid="capture-save">{pending ? "Saving…" : "Save"}</button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {!showTitle && <button type="button" className="link" onClick={() => setShowTitle(true)}>Add a title</button>}
        {aiOn && (
          <label className="inline-flex cursor-pointer items-center gap-1.5" title="Suggests tags when you save, using the AI budget">
            <input type="checkbox" checked={autoTag} onChange={(e) => toggleAuto(e.target.checked)} data-testid="autotag-toggle" />
            <Sparkles size={13} aria-hidden /> Auto-tag on save
          </label>
        )}
        {visibility !== "admins_only" && <span className="font-medium text-[#8a5f00]">Guests will be able to read this note.</span>}
        {msg && <span role={msg.kind === "err" ? "alert" : "status"} className={msg.kind === "err" ? "font-medium text-danger" : "font-medium text-moss"} data-testid="capture-msg">{msg.text}</span>}
      </div>
    </section>
  );
}
