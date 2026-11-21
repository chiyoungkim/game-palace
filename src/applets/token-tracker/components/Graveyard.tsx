"use client";

import { Undo2 } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import type { Tracker } from "../store/tracker";
import { useConfirm, useToast } from "./feedback";
import { TokenFace } from "./TokenFace";

export function Graveyard({ store }: { store: StoreApi<Tracker> }) {
  const yard = useStore(store, (s) => s.board.graveyard);
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();
  if (yard.length === 0) return null;
  return (
    <section aria-label="Graveyard" className="card p-3" data-testid="graveyard">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="flex min-h-11 items-center gap-2 font-display text-base font-semibold text-walnut" aria-expanded={open} onClick={() => setOpen(!open)}>Graveyard <span className="badge">{yard.length}</span><span aria-hidden>{open ? "▾" : "▸"}</span></button>
        {open && <button type="button" className="btn btn-sm btn-danger" onClick={async () => { if (await confirm({ title: "Empty the graveyard?", body: "These tokens can't be brought back afterwards.", confirm: "Empty it", danger: true })) { store.getState().clearGraveyard(); toast.say("Graveyard emptied"); } }}>Empty</button>}
      </div>
      {open && (
        <ul className="mt-2 flex flex-wrap gap-3">
          {yard.map((t) => (
            <li key={t.id} className="w-[96px]" data-testid="grave-item">
              <div className="h-[134px] w-[96px] opacity-80"><TokenFace token={t} size="small" /></div>
              <button type="button" className="btn btn-sm mt-1 min-h-10 w-full" data-testid="restore" onClick={() => { store.getState().restore(t.id); toast.say(`${t.name} is back`); }}><Undo2 className="size-3.5" aria-hidden />Restore</button>
            </li>
          ))}
        </ul>
      )}
      {open && <p className="mt-2 text-xs text-muted">Restored tokens come back untapped{" "}and, unless they have haste, summoning sick. Counters and attachments are lost.</p>}
    </section>
  );
}
