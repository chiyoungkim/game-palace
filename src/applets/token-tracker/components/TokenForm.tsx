"use client";

import { ImageIcon } from "lucide-react";
import { useState } from "react";
import { optInt } from "../model/numbers";
import { clampQuantity } from "../model/board";
import { COLORS, COLOR_NAME, LIMITS, type Color, type TokenTemplate } from "../model/types";
import { ArtPicker } from "./ArtPicker";
import { Modal } from "./Modal";

export type TokenSpec = Omit<TokenTemplate, "id">;
const COLOR_CHIP: Record<Color, string> = { W: "#f6efd9", U: "#9cc7e6", B: "#6b625c", R: "#e8947a", G: "#8fc283", C: "#d8d2c6" };

interface Props {
  title: string;
  initial?: TokenTemplate;
  /** show quantity + "save as preset" (making tokens) rather than just editing a preset */
  creating?: boolean;
  submitLabel: string;
  /** return an error message to keep the form open */
  onSubmit: (spec: TokenSpec, extra: { quantity: number; savePreset: boolean }) => string | null | void;
  onClose: () => void;
}

export function TokenForm({ title, initial, creating, submitLabel, onSubmit, onClose }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [creature, setCreature] = useState(initial ? initial.power !== null : true);
  const [power, setPower] = useState(String(initial?.power ?? 1));
  const [toughness, setToughness] = useState(String(initial?.toughness ?? 1));
  const [colors, setColors] = useState<Color[]>(initial?.colors ?? []);
  const [abilities, setAbilities] = useState(initial?.abilities ?? "");
  const [haste, setHaste] = useState(initial?.hasHaste ?? false);
  const [art, setArt] = useState<string | undefined>(initial?.imageUrl);
  const [artOpen, setArtOpen] = useState(false);
  const [qty, setQty] = useState("1");
  const [save, setSave] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give the token a name.");
    const p = creature ? optInt(power, -99, 999) : null;
    const t = creature ? optInt(toughness, -99, 999) : null;
    if (creature && (p === null || t === null)) return setError("Power and toughness must be numbers.");
    const err = onSubmit({ name: name.trim(), power: p, toughness: t, colors, abilities: abilities.trim() || undefined, imageUrl: art, hasHaste: haste }, { quantity: clampQuantity(qty), savePreset: save });
    if (err) setError(err);
  };
  const toggle = (c: Color) => setColors((l) => (l.includes(c) ? l.filter((x) => x !== c) : [...l, c]));

  return (
    <>
      <Modal title={title} onClose={onClose}>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div><label className="label" htmlFor="tf-name">Name</label><input id="tf-name" className="input" value={name} maxLength={LIMITS.maxName} onChange={(e) => { setName(e.target.value); setError(null); }} autoFocus data-testid="tf-name" /></div>
          <div>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={creature} onChange={(e) => setCreature(e.target.checked)} />Creature (has power and toughness)</label>
            {creature && (
              <div className="mt-1 flex items-center gap-2">
                <input aria-label="Power" inputMode="numeric" className="input w-20 text-center" value={power} onChange={(e) => setPower(e.target.value.replace(/[^\d-]/g, "").slice(0, 4))} data-testid="tf-power" />
                <span className="text-lg font-bold">/</span>
                <input aria-label="Toughness" inputMode="numeric" className="input w-20 text-center" value={toughness} onChange={(e) => setToughness(e.target.value.replace(/[^\d-]/g, "").slice(0, 4))} data-testid="tf-toughness" />
              </div>
            )}
          </div>
          <div>
            <span className="label">Colors</span>
            <div className="flex flex-wrap gap-2">
              {COLORS.map((c) => <button key={c} type="button" aria-pressed={colors.includes(c)} onClick={() => toggle(c)} className={`min-h-11 rounded-full border-2 px-3 text-sm font-semibold ${colors.includes(c) ? "border-brand" : "border-line"}`} style={{ background: COLOR_CHIP[c] }}>{COLOR_NAME[c]}</button>)}
            </div>
          </div>
          <div><label className="label" htmlFor="tf-abilities">Abilities (optional)</label><textarea id="tf-abilities" className="input min-h-20" value={abilities} maxLength={LIMITS.maxText} onChange={(e) => setAbilities(e.target.value)} placeholder="Flying, {T}: add {G}" /></div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={haste} onChange={(e) => setHaste(e.target.checked)} />Haste (no summoning sickness)</label>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- remote card art */}
            {art && <img src={art} alt="" className="h-14 w-20 rounded object-cover" />}
            <button type="button" className="btn" onClick={() => setArtOpen(true)}><ImageIcon className="size-4" />{art ? "Change art" : "Pick art"}</button>
            {art && <button type="button" className="btn btn-sm" onClick={() => setArt(undefined)}>Automatic</button>}
          </div>
          {creating && (
            <div className="flex flex-wrap items-center gap-4 border-t border-line pt-3">
              <label className="flex items-center gap-2 text-sm">How many <input aria-label="Quantity" inputMode="numeric" className="input w-20 text-center" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 3))} data-testid="tf-qty" /></label>
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={save} onChange={(e) => setSave(e.target.checked)} />Save as preset</label>
            </div>
          )}
          {error && <p role="alert" className="text-sm font-medium text-danger" data-testid="tf-error">{error}</p>}
          <button className="btn btn-primary min-h-11 w-full" type="submit" data-testid="tf-submit">{submitLabel}</button>
        </form>
      </Modal>
      {artOpen && <ArtPicker name={name.trim() || "token"} current={art} onClose={() => setArtOpen(false)} onPick={(u) => { setArt(u); setArtOpen(false); }} />}
    </>
  );
}
