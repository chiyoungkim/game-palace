"use client";

import { Minus, Plus, RotateCcw, RotateCw, Skull, Copy } from "lucide-react";
import { useState } from "react";
import type { StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { clampInt } from "../model/numbers";
import { plural } from "../model/labels";
import { groupKey } from "../model/grouping";
import type { Tracker } from "../store/tracker";
import { Modal } from "./Modal";
import { useToast } from "./feedback";
import { TokenFace } from "./TokenFace";


/** Work on part of a stack: pick how many, then tap / counter / remove. The tokens you act on leave the stack (they no longer match); matching tokens merge back automatically. */
export function StackDialog({ store, anchorId, onClose, onManage }: { store: StoreApi<Tracker>; anchorId: string; onClose: () => void; onManage: (id: string) => void }) {
  const board = useStore(store, (s) => s.board);
  const size = useStore(store, (s) => s.settings.cardSize);
  const toast = useToast();
  const anchor = board.tokens.find((t) => t.id === anchorId);
  const key = anchor ? groupKey(anchor) : "";
  const ids = anchor ? board.tokens.filter((t) => groupKey(t) === key).map((t) => t.id) : [];
  const [raw, setRaw] = useState<string>("");
  const n = raw === "" ? ids.length : clampInt(raw, 1, Math.max(1, ids.length), ids.length);
  if (!anchor || ids.length === 0) return null;
  const pick = ids.slice(0, n);
  const done = (msg: string) => { toast.say(msg); onClose(); };
  const st = store.getState();
  const set = (v: number) => setRaw(String(clampInt(v, 1, ids.length, ids.length)));
  return (
    <Modal title={`${anchor.name} ×${ids.length}`} onClose={onClose}>
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <div className="h-[168px] w-[120px] shrink-0"><TokenFace token={anchor} size={size} count={ids.length} /></div>
        <div className="w-full min-w-0 flex-1 space-y-3">
          <div>
            <label className="label" htmlFor="stack-n">How many of the {ids.length}?</label>
            <div className="flex items-center gap-2">
              <button type="button" className="btn size-11 !p-0" aria-label="One fewer" onClick={() => set(n - 1)}><Minus className="size-4" /></button>
              <input id="stack-n" data-testid="stack-n" inputMode="numeric" className="input w-20 text-center" value={raw === "" ? String(ids.length) : raw} onChange={(e) => setRaw(e.target.value.replace(/\D/g, "").slice(0, 3))} onBlur={() => setRaw(String(n))} />
              <button type="button" className="btn size-11 !p-0" aria-label="One more" onClick={() => set(n + 1)}><Plus className="size-4" /></button>
              <button type="button" className="btn btn-sm" onClick={() => setRaw(String(ids.length))}>All</button>
            </div>
            {ids.length > 2 && <input type="range" min={1} max={ids.length} value={n} onChange={(e) => set(Number(e.target.value))} className="mt-2 w-full accent-brand" aria-label="How many" />}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {anchor.isTapped
              ? <button type="button" className="btn btn-primary min-h-11" data-testid="stack-untap" onClick={() => { st.tap(pick, false); done(`Untapped ${plural(n, anchor.name)}`); }}><RotateCcw className="size-4" />Untap {n}</button>
              : <button type="button" className="btn btn-primary min-h-11" data-testid="stack-tap" onClick={() => { st.tap(pick, true); done(`Tapped ${plural(n, anchor.name)}`); }}><RotateCw className="size-4" />Tap {n}</button>}
            <button type="button" className="btn btn-danger min-h-11" data-testid="stack-kill" onClick={() => { st.kill(pick); done(`${plural(n, anchor.name)} went to the graveyard`); }}><Skull className="size-4" />Remove {n}</button>
            <button type="button" className="btn min-h-11" data-testid="stack-plus" onClick={() => { st.counter(pick, "+1/+1", 1); done(`+1/+1 counter on ${plural(n, anchor.name)}`); }}><Plus className="size-4" />+1/+1 on {n}</button>
            <button type="button" className="btn min-h-11" data-testid="stack-minus" onClick={() => { st.counter(pick, "-1/-1", 1); done(`-1/-1 counter on ${plural(n, anchor.name)}`); }}><Minus className="size-4" />-1/-1 on {n}</button>
            <button type="button" className="btn min-h-11" onClick={() => { st.duplicate(ids[0]); done(`Added another ${anchor.name}`); }}><Copy className="size-4" />Add one more</button>
            <button type="button" className="btn min-h-11" onClick={() => { onClose(); onManage(pick[0]); }}>More…</button>
          </div>
          <p className="text-xs text-muted">Tokens you change leave the stack; tokens that match again join back together by themselves.</p>
        </div>
      </div>
    </Modal>
  );
}
