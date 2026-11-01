"use client";

import { useEffect, useState } from "react";

export interface Person { id: number; name: string }

const KEY = "gp-ticking-as";
export const TICK_COOKIE = "gp_tick_as";

/** The shared-device choice, if any (localStorage, mirrored in a cookie so plain form posts honour it). */
function stored(valid: string[]): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && valid.includes(v) ? v : null;
  } catch {
    return null;
  }
}
function store(v: string) {
  try { localStorage.setItem(KEY, v); } catch { /* storage unavailable: the choice lasts until reload */ }
  document.cookie = `${TICK_COOKIE}=${encodeURIComponent(v)}; path=/; max-age=31536000; samesite=lax`;
}

/** The person Done / ticks are credited to on this device right now ("none" = no one). */
export function currentTickingAs(people: Person[], meId: number): string {
  const s = stored([...people.map((p) => String(p.id)), "none"]);
  return s ?? defaultFor(people, meId);
}

const defaultFor = (people: Person[], meId: number) => (people.some((p) => p.id === meId) ? String(meId) : "none");

/** "Credited to" for Done: opted-in people plus "No one". Follows the device's "Ticking as" choice, else the signed-in admin. Renders nothing when nobody earns points. */
export function CreditSelect({ people, meId, className = "", label = "Credit" }: { people: Person[]; meId: number; className?: string; label?: string }) {
  const valid = [...people.map((p) => String(p.id)), "none"];
  const [value, setValue] = useState(defaultFor(people, meId));
  useEffect(() => {
    const s = stored(valid);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (s) setValue(s);
    const on = (e: Event) => setValue((e as CustomEvent<string>).detail);
    window.addEventListener("gp:ticking-as", on);
    return () => window.removeEventListener("gp:ticking-as", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (people.length === 0) return null;
  return (
    <label className={`flex items-center gap-1 text-xs text-muted ${className}`}>
      <span>{label}</span>
      <select name="credit" value={value} onChange={(e) => setValue(e.target.value)} className="input w-auto py-1 text-xs" aria-label="Credited to" data-testid="credit-select">
        {people.map((p) => <option key={p.id} value={p.id}>{p.id === meId ? `${p.name} (me)` : p.name}</option>)}
        <option value="none">No one</option>
      </select>
    </label>
  );
}

/** "Ticking as: [me]" for a shared device: whoever is picked earns the points for the ticks and Dones made here. Remembered on this device. */
export function TickingAs({ people, meId }: { people: Person[]; meId: number }) {
  const valid = [...people.map((p) => String(p.id)), "none"];
  const [value, setValue] = useState(defaultFor(people, meId));
  useEffect(() => {
    const s = stored(valid);
    if (s) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setValue(s);
      store(s);
    } else {
      document.cookie = `${TICK_COOKIE}=; path=/; max-age=0`;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (people.length === 0) return null;
  return (
    <label className="flex items-center gap-1.5 text-sm" data-testid="ticking-as">
      <span className="text-muted">Ticking as</span>
      <select value={value} className="input w-auto py-1 text-sm" aria-label="Ticking as" onChange={(e) => { setValue(e.target.value); store(e.target.value); window.dispatchEvent(new CustomEvent("gp:ticking-as", { detail: e.target.value })); }}>
        {people.map((p) => <option key={p.id} value={p.id}>{p.id === meId ? `${p.name} (me)` : p.name}</option>)}
        <option value="none">No one</option>
      </select>
    </label>
  );
}
