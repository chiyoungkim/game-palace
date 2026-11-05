"use client";

import { useId, useState } from "react";

export interface PickMember {
  id: number;
  name: string;
}

/**
 * "Who's on this stay": chips for the people, a search box over members (first name + last initial for visitors), and a way to add
 * someone who is not in the system by name. Posts `guestId` (the main guest, admin form only), `guestUserId` (repeated) and `guestName` (repeated).
 */
export function GuestPicker({
  members,
  initialUserIds = [],
  initialNames = [],
  primaryId = null,
  lockedPrimary = false,
  excludeIds = [],
  label = "Guests",
  hint,
}: {
  members: PickMember[];
  initialUserIds?: number[];
  initialNames?: string[];
  /** admin form: who is the main guest. Visitor form: omitted (the requester is implied) */
  primaryId?: number | null;
  /** visitor form: there is no "main" chooser and no guestId field */
  lockedPrimary?: boolean;
  /** members that must not be offered (e.g. me, my linked partner) */
  excludeIds?: number[];
  label?: string;
  hint?: string;
}) {
  const [ids, setIds] = useState<number[]>(() => initialUserIds.filter((id) => !excludeIds.includes(id)));
  const [names, setNames] = useState<string[]>(initialNames);
  const [primary, setPrimary] = useState<number | null>(primaryId ?? initialUserIds[0] ?? null);
  const [q, setQ] = useState("");
  const [extra, setExtra] = useState("");
  const listId = useId();
  const byId = new Map(members.map((m) => [m.id, m]));
  const matches = members
    .filter((m) => !ids.includes(m.id) && !excludeIds.includes(m.id) && (q.trim() === "" ? false : m.name.toLowerCase().includes(q.trim().toLowerCase())))
    .slice(0, 8);
  const addMember = (id: number) => {
    setIds((p) => (p.includes(id) ? p : [...p, id]));
    setPrimary((p) => p ?? id);
    setQ("");
  };
  const removeMember = (id: number) => {
    setIds((p) => p.filter((x) => x !== id));
    setPrimary((p) => (p === id ? (ids.find((x) => x !== id) ?? null) : p));
  };
  const addName = () => {
    const n = extra.trim().replace(/\s+/g, " ").slice(0, 60);
    if (n) setNames((p) => [...p, n]);
    setExtra("");
  };
  const total = ids.length + names.length + (lockedPrimary ? 1 : 0);
  return (
    <fieldset className="space-y-2 sm:col-span-2" data-testid="guest-picker">
      <legend className="label">{label} <span className="font-normal text-muted" data-testid="party-count">· {total} {total === 1 ? "person" : "people"}</span></legend>
      {!lockedPrimary && <input type="hidden" name="guestId" value={primary ?? ""} />}
      {ids.map((id) => <input key={id} type="hidden" name="guestUserId" value={id} />)}
      {names.map((n, i) => <input key={`${n}-${i}`} type="hidden" name="guestName" value={n} />)}
      <ul className="flex flex-wrap gap-1.5" aria-label="People on this stay">
        {ids.map((id) => (
          <li key={id} className="flex min-h-11 items-center gap-1 rounded-full border border-line bg-white py-1 pl-3 pr-1 text-sm" data-testid="guest-chip">
            <span className="font-medium text-walnut">{byId.get(id)?.name ?? "Someone"}</span>
            {!lockedPrimary && (primary === id ? (
              <span className="badge bg-brand/15 text-brand" data-testid="guest-main">Main</span>
            ) : (
              <button type="button" className="btn btn-sm min-h-9" onClick={() => setPrimary(id)} aria-label={`Make ${byId.get(id)?.name ?? "this person"} the main guest`}>Make main</button>
            ))}
            <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-black/5" onClick={() => removeMember(id)} aria-label={`Remove ${byId.get(id)?.name ?? "this person"}`}>✕</button>
          </li>
        ))}
        {names.map((n, i) => (
          <li key={`${n}-${i}`} className="flex min-h-11 items-center gap-1 rounded-full border border-dashed border-line bg-white py-1 pl-3 pr-1 text-sm" data-testid="guest-chip-name">
            <span className="font-medium text-walnut">{n}</span>
            <span className="text-xs text-muted">not in the system</span>
            <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-black/5" onClick={() => setNames((p) => p.filter((_, j) => j !== i))} aria-label={`Remove ${n}`}>✕</button>
          </li>
        ))}
      </ul>
      <div className="relative">
        <input
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          aria-label="Search people to add"
          className="input min-h-11"
          placeholder="Search people to add…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (matches[0]) addMember(matches[0].id); } }}
          data-testid="guest-search"
          autoComplete="off"
        />
        {matches.length > 0 && (
          <ul id={listId} role="listbox" className="mt-1 divide-y divide-line overflow-hidden rounded-lg border border-line bg-white shadow-sm" data-testid="guest-options">
            {matches.map((m) => (
              <li key={m.id} role="option" aria-selected={false}>
                <button type="button" className="flex min-h-11 w-full items-center px-3 text-left text-sm hover:bg-black/5" onClick={() => addMember(m.id)}>{m.name}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex gap-1.5">
        <input
          className="input min-h-11 flex-1"
          aria-label="Add someone not in the system"
          placeholder="Add someone not in the system (name only)"
          value={extra}
          maxLength={60}
          onChange={(e) => setExtra(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addName(); } }}
          data-testid="guest-extra-name"
        />
        <button type="button" className="btn min-h-11" onClick={addName} data-testid="guest-extra-add">Add</button>
      </div>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </fieldset>
  );
}
