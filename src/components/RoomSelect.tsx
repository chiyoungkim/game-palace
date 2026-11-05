"use client";

import { useEffect, useRef, useState } from "react";

export interface RoomOption {
  id: number;
  name: string;
  sleeps: number | null;
  external: boolean;
  dogFriendly: boolean;
  /** extra text for external places ("Mia's place") */
  label?: string | null;
}
export interface Occupancy {
  roomId: number;
  /** house-timezone local "yyyy-MM-ddTHH:mm" strings, so they compare with the datetime-local fields directly */
  from: string;
  to: string;
  people: number;
  /** "Nov 3–5" */
  range: string;
}

/**
 * Room dropdown with a live occupancy hint: "Basement · sleeps 2 · 1 already there Nov 3–5". It reads the arrive/depart fields of
 * the surrounding form. Capacity is only a suggestion: nothing is disabled.
 */
export function RoomSelect({ rooms, occupancy, defaultValue }: { rooms: RoomOption[]; occupancy: Occupancy[]; defaultValue: number | null }) {
  const ref = useRef<HTMLSelectElement>(null);
  const [win, setWin] = useState<{ from: string; to: string }>({ from: "", to: "" });
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const read = () => {
      const f = (form.elements.namedItem("arriveAt") as HTMLInputElement | null)?.value ?? "";
      const t = (form.elements.namedItem("departAt") as HTMLInputElement | null)?.value ?? "";
      setWin({ from: f, to: t });
    };
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => { form.removeEventListener("input", read); form.removeEventListener("change", read); };
  }, []);
  const hint = (r: RoomOption) => {
    const there = occupancy.filter((o) => o.roomId === r.id && (!win.from || !win.to ? true : o.from < win.to && win.from < o.to));
    if (there.length === 0) return "";
    const n = there.reduce((s, o) => s + o.people, 0);
    return ` · ${n} already there ${there.map((o) => o.range).join(", ")}`;
  };
  const opt = (r: RoomOption) => (
    <option key={r.id} value={r.id}>
      {r.external ? "📍 " : ""}{r.name}{r.external && r.label ? ` (${r.label})` : ""}{r.sleeps != null ? ` · sleeps ${r.sleeps}` : ""}{r.dogFriendly && !r.external ? " · dog-friendly" : ""}{hint(r)}
    </option>
  );
  return (
    <select ref={ref} name="roomId" className="input" defaultValue={defaultValue ?? ""} data-testid="stay-room-select">
      <option value="">Unassigned</option>
      <optgroup label="In the house">{rooms.filter((r) => !r.external).map(opt)}</optgroup>
      {rooms.some((r) => r.external) && <optgroup label="Elsewhere">{rooms.filter((r) => r.external).map(opt)}</optgroup>}
    </select>
  );
}
