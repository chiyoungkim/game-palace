"use client";

import { useState } from "react";

/** Searchable base-game picker ("This is an expansion of…"). */
export function ParentPicker({ bases, defaultValue }: { bases: { id: number; name: string }[]; defaultValue: number | null }) {
  const [q, setQ] = useState("");
  const [val, setVal] = useState<string>(defaultValue ? String(defaultValue) : "");
  const shown = bases.filter((b) => !q.trim() || b.name.toLowerCase().includes(q.trim().toLowerCase()) || String(b.id) === val);
  return (
    <div className="space-y-2" data-testid="parent-picker">
      <input className="input" placeholder="Search base games…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search base games" />
      <select name="parentGameId" className="input" value={val} onChange={(e) => setVal(e.target.value)} aria-label="Base game">
        <option value="">Not an expansion (or no base chosen)</option>
        {shown.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </div>
  );
}
