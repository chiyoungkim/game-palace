"use client";

import { X } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { MAX_TAGS, normalizeTag } from "@/lib/brain-shared";

export interface TagCount { tag: string; n: number }

/** Chips plus a text box that suggests existing tags as you type. Enter, comma or Tab adds; Backspace on an empty box removes the last chip. */
export function TagInput({ value, onChange, suggestions, placeholder = "Add tags", label = "Tags", className = "" }: { value: string[]; onChange: (tags: string[]) => void; suggestions: TagCount[]; placeholder?: string; label?: string; className?: string}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const listId = useId();
  const local = useRef<HTMLInputElement>(null);
  const q = normalizeTag(text);
  const matches = useMemo(() => {
    const have = new Set(value);
    const pool = suggestions.filter((s) => !have.has(s.tag));
    if (!q) return pool.slice(0, 6);
    return [...pool.filter((s) => s.tag.startsWith(q)), ...pool.filter((s) => !s.tag.startsWith(q) && s.tag.includes(q))].slice(0, 6);
  }, [q, suggestions, value]);
  const add = (raw: string) => {
    const t = normalizeTag(raw);
    setText("");
    setHi(-1);
    if (!t || value.includes(t) || value.length >= MAX_TAGS) return;
    onChange([...value, t]);
  };
  return (
    <div className={`relative ${className}`}>
      <div className="input flex min-h-10 flex-wrap items-center gap-1.5 py-1.5" onClick={() => local.current?.focus()}>
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand" data-testid="tag-chip">
            #{t}
            <button type="button" aria-label={`Remove tag ${t}`} className="rounded-full hover:bg-brand/20" onClick={() => onChange(value.filter((x) => x !== t))}><X size={12} aria-hidden /></button>
          </span>
        ))}
        <input
          ref={local}
          role="combobox"
          value={text}
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          placeholder={value.length ? "" : placeholder}
          className="min-w-24 flex-1 bg-transparent text-base outline-none sm:text-sm"
          data-testid="tag-input"
          onChange={(e) => {
            const v = e.target.value;
            if (/[,\n]$/.test(v)) add(v.slice(0, -1));
            else { setText(v); setOpen(true); setHi(-1); }
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => { setTimeout(() => setOpen(false), 120); if (text.trim()) add(text); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); setOpen(true); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, -1)); }
            else if (e.key === "Enter" && !(e.metaKey || e.ctrlKey)) {
              if (hi >= 0 && matches[hi]) { e.preventDefault(); add(matches[hi].tag); }
              else if (text.trim()) { e.preventDefault(); add(text); }
            } else if (e.key === "Tab" && text.trim()) { e.preventDefault(); add(hi >= 0 && matches[hi] ? matches[hi].tag : text); }
            else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
            else if (e.key === "Escape") setOpen(false);
          }}
        />
      </div>
      {open && matches.length > 0 && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 z-30 mt-1 max-h-48 overflow-auto rounded-xl border border-line bg-white p-1 text-sm shadow-xl" data-testid="tag-suggestions">
          {matches.map((m, i) => (
            <li key={m.tag} role="option" aria-selected={i === hi}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(m.tag)} className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left ${i === hi ? "bg-brand/10" : "hover:bg-black/5"}`}>
                <span>#{m.tag}</span><span className="text-xs text-muted">{m.n}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
