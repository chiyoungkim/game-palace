"use client";

import { useEffect, useId, useRef, useState } from "react";
import { baseFromBgg, exactBase, rankBases, suggestBase, type BaseOption } from "@/lib/parent-match";

export interface BggPick {
  isExpansion: boolean;
  baseBggIds: number[];
  bases: { id: number; name: string }[];
}

/** "This is an expansion of…": a combobox that suggests base games as you type. Submits the id as parentGameId. */
export function ParentPicker({ bases, defaultValue }: { bases: BaseOption[]; defaultValue: number | null }) {
  const uid = useId();
  const [chosen, setChosen] = useState<number | null>(defaultValue);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [nameText, setNameText] = useState("");
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [fromBgg, setFromBgg] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const chosenBase = bases.find((b) => b.id === chosen) ?? null;
  const options = rankBases(bases, q);
  const suggestion = chosen == null ? suggestBase(nameText, bases) : null;

  // follow the game's own Name field (also on load, when editing) and BGG picks
  useEffect(() => {
    const form = root.current?.closest("form");
    const nameEl = form?.querySelector<HTMLInputElement>('input[name="name"]');
    if (nameEl) setNameText(nameEl.value);
    const onInput = (e: Event) => {
      const t = e.target as HTMLInputElement;
      if (t?.name === "name" && form?.contains(t)) setNameText(t.value);
    };
    const onBgg = (e: Event) => {
      const d = (e as CustomEvent<BggPick>).detail;
      setNameText(form?.querySelector<HTMLInputElement>('input[name="name"]')?.value ?? "");
      if (!d.isExpansion) { setMissing(null); setFromBgg(false); return; }
      const base = baseFromBgg(bases, d.baseBggIds);
      if (base) { setChosen(base.id); setMissing(null); setFromBgg(true); }
      else { setMissing(d.bases[0]?.name ?? "the base game"); setFromBgg(false); }
    };
    document.addEventListener("input", onInput);
    window.addEventListener("gp:bgg-pick", onBgg);
    return () => { document.removeEventListener("input", onInput); window.removeEventListener("gp:bgg-pick", onBgg); };
  }, [bases]);

  function choose(id: number) {
    setChosen(id); setQ(""); setOpen(false); setMissing(null); setFromBgg(false);
  }
  function commitExact() {
    const hit = exactBase(bases, q);
    if (hit) { choose(hit.id); return true; }
    return false;
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); } }
    else if (e.key === "Enter") {
      if (open && options[active]) { e.preventDefault(); choose(options[active].id); }
      else if (commitExact()) e.preventDefault();
      else if (q.trim()) e.preventDefault(); // never submit the form with unresolved search text
    }
  }

  return (
    <div className="space-y-2" data-testid="parent-picker" ref={root}>
      <input type="hidden" name="parentGameId" value={chosen ?? ""} />
      {chosenBase ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="parent-chip">
          <span className="inline-flex items-center gap-2 rounded-full bg-brand/10 px-3 py-1 text-sm">
            Expansion of: <b>{chosenBase.name}</b>
            {fromBgg && <span className="text-xs text-muted">(from BoardGameGeek)</span>}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => { setChosen(null); setQ(chosenBase.name); setOpen(true); setActive(0); setDismissed(null); setTimeout(() => input.current?.focus(), 0); }}>Change</button>
          <button type="button" className="btn btn-sm" aria-label="Not an expansion" title="Not an expansion" onClick={() => { setChosen(null); setFromBgg(false); setDismissed(chosenBase.id); }}>✕</button>
        </div>
      ) : (
        <div className="relative">
          <input
            ref={input}
            className="input"
            role="combobox"
            aria-expanded={open && options.length > 0}
            aria-controls={`${uid}-list`}
            aria-autocomplete="list"
            aria-activedescendant={open && options[active] ? `${uid}-opt-${options[active].id}` : undefined}
            aria-label="Search base games"
            placeholder="Type a base game, e.g. Wingspan"
            autoComplete="off"
            value={q}
            onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
            onFocus={() => setOpen(true)}
            onBlur={() => { commitExact(); setTimeout(() => setOpen(false), 120); }}
            onKeyDown={onKey}
          />
          {open && options.length > 0 && (
            <ul id={`${uid}-list`} role="listbox" aria-label="Base games" className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-surface shadow-lg" data-testid="parent-options">
              {options.map((b, i) => (
                <li key={b.id} id={`${uid}-opt-${b.id}`} role="option" aria-selected={i === active} data-testid="parent-option" className={`cursor-pointer px-3 py-2 text-sm ${i === active ? "bg-brand/15" : ""}`} onMouseDown={(e) => { e.preventDefault(); choose(b.id); }} onMouseEnter={() => setActive(i)}>
                  {b.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {suggestion && suggestion.id !== dismissed && (
        <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="parent-suggest">
          <span>Looks like an expansion of <b>{suggestion.name}</b>.</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => choose(suggestion.id)}>Use it</button>
        </p>
      )}
      {missing && chosen == null && <p className="text-xs text-muted" data-testid="parent-missing">Base game ({missing}) isn&apos;t in your library yet.</p>}
    </div>
  );
}
