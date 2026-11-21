"use client";

import { Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { clampInt } from "../model/numbers";
import { plural } from "../model/labels";
import { clampQuantity } from "../model/board";
import { COMMON_TOKENS, type TokenTemplate } from "../model/types";
import type { Tracker } from "../store/tracker";
import { useConfirm, useToast } from "./feedback";
import { TokenForm, type TokenSpec } from "./TokenForm";

const CONFIRM_ABOVE = 20;

/** One tap to make tokens: pick how many, tap a preset. Saved presets come first, then the common ones. */
export function QuickCreate({ store }: { store: StoreApi<Tracker> }) {
  const templates = useStore(store, (s) => s.templates);
  const presetArt = useStore(store, (s) => s.presetArt);
  const full = useStore(store, (s) => s.board.tokens.length >= 300);
  const [qty, setQty] = useState("1");
  const [custom, setCustom] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();
  const q = clampQuantity(qty);

  const make = async (spec: TokenSpec & { id?: string }, n: number) => {
    if (n > CONFIRM_ABOVE && !(await confirm({ title: `Add ${n} tokens?`, body: `That's a lot of ${spec.name} tokens at once.`, confirm: `Add ${n}` }))) return;
    const added = store.getState().add(spec, n);
    if (added === 0) toast.say("The board is full (300 tokens).", "error");
    else toast.count(`add:${spec.name}`, added, (t) => `Added ${plural(t, spec.name)}`);
  };
  const quick = (t: TokenTemplate) => make({ ...t, imageUrl: t.imageUrl ?? presetArt[t.name] }, q);
  const all = [...templates, ...COMMON_TOKENS];

  return (
    <section aria-label="Create tokens" className="card space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-medium" htmlFor="qty">How many</label>
        <button type="button" className="btn size-11 !p-0" aria-label="Fewer" onClick={() => setQty(String(clampInt(q - 1, 1, 99, 1)))}>−</button>
        <input id="qty" data-testid="qty" inputMode="numeric" className="input w-16 text-center" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 3))} onBlur={() => setQty(String(q))} />
        <button type="button" className="btn size-11 !p-0" aria-label="More" onClick={() => setQty(String(clampInt(q + 1, 1, 99, 1)))}>+</button>
        <button type="button" className="btn min-h-11 flex-1 sm:ml-auto sm:flex-none" onClick={() => setCustom(true)} data-testid="custom-token"><Sparkles className="size-4" />Custom token</button>
      </div>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible" data-testid="presets">
        {all.map((t) => (
          <button key={t.id} type="button" disabled={full} onClick={() => quick(t)} className="btn min-h-11 shrink-0 !px-3 !text-[13px]" data-testid="preset">
            <Plus className="size-4" aria-hidden />{t.name}
          </button>
        ))}
      </div>
      {custom && (
        <TokenForm title="Custom token" creating submitLabel="Add token" onClose={() => setCustom(false)}
          onSubmit={(spec, { quantity, savePreset }) => {
            if (savePreset) { const r = store.getState().addTemplate(spec); if (!r.ok) return r.error; }
            void make(spec, quantity);
            setCustom(false);
          }} />
      )}
    </section>
  );
}
