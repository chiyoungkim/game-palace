"use client";

import { Copy, ImageIcon, Minus, Paperclip, Plus, Skull, Trash2 } from "lucide-react";
import { useState } from "react";
import type { StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { currentPower, currentToughness, isCreature } from "../model/stats";
import { BUILTIN_COUNTERS, MINUS, PLUS } from "../model/types";
import type { Tracker } from "../store/tracker";
import { artClient, type ArtCard } from "../scryfall/client";
import { AbilityText } from "./AbilityText";
import { ArtPicker } from "./ArtPicker";
import { useToast } from "./feedback";
import { Modal } from "./Modal";

/** Number you can type in: empty or junk changes nothing (no NaN ever reaches the board). */
function Amount({ value, onSet, label }: { value: number; onSet: (n: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => { if (draft !== null && draft.trim() !== "" && Number.isFinite(Number(draft))) onSet(Number(draft)); setDraft(null); };
  return <input aria-label={label} inputMode="numeric" className="input w-16 text-center" value={draft ?? String(value)} onChange={(e) => setDraft(e.target.value.replace(/[^\d-]/g, "").slice(0, 4))} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

export function ManageDialog({ store, tokenId, onClose }: { store: StoreApi<Tracker>; tokenId: string; onClose: () => void }) {
  const token = useStore(store, (s) => s.board.tokens.find((t) => t.id === tokenId));
  const customTypes = useStore(store, (s) => s.counterTypes);
  const toast = useToast();
  const [artOpen, setArtOpen] = useState(false);
  const [attName, setAttName] = useState("");
  const [attEffect, setAttEffect] = useState("");
  const [found, setFound] = useState<ArtCard[] | null>(null);
  const [searching, setSearching] = useState<"idle" | "busy" | "failed">("idle");
  const st = store.getState();
  if (!token) return null;
  const types = [...BUILTIN_COUNTERS.map((c) => ({ type: c.type as string, icon: c.icon as string })), ...customTypes.map((c) => ({ type: c.type, icon: c.icon }))];
  const have = (type: string) => (type === PLUS ? Math.max(0, token.net) : type === MINUS ? Math.max(0, -token.net) : token.counters.find((c) => c.type === type)?.count ?? 0);
  const shown = types.filter((t) => have(t.type) > 0 || t.type === PLUS || t.type === MINUS);
  const addable = types.filter((t) => !shown.includes(t));

  const search = async () => {
    if (!attName.trim()) return;
    setSearching("busy");
    try { setFound((await artClient().search(attName.trim(), "attachment")).slice(0, 8)); setSearching("idle"); } catch { setSearching("failed"); }
  };

  return (
    <>
      <Modal title={token.name} onClose={onClose}>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {isCreature(token) && <span className="rounded-md bg-walnut px-2 py-1 font-black text-white">{currentPower(token)}/{currentToughness(token)}</span>}
            {token.abilities && <span className="min-w-0 flex-1 text-muted"><AbilityText text={token.abilities} /></span>}
          </div>

          <section aria-label="Counters">
            <h3 className="label">Counters</h3>
            <ul className="space-y-2">
              {shown.map((c) => (
                <li key={c.type} className="flex items-center gap-2">
                  <span className="w-28 min-w-0 truncate text-sm font-medium">{c.icon} {c.type}</span>
                  <button type="button" className="btn size-11 !p-0" aria-label={`Remove one ${c.type} counter`} onClick={() => st.counter([token.id], c.type, -1, c.icon)}><Minus className="size-4" /></button>
                  <Amount label={`${c.type} counters`} value={have(c.type)} onSet={(n) => st.setCounter(token.id, c.type, n, c.icon)} />
                  <button type="button" className="btn size-11 !p-0" aria-label={`Add one ${c.type} counter`} onClick={() => st.counter([token.id], c.type, 1, c.icon)}><Plus className="size-4" /></button>
                </li>
              ))}
            </ul>
            {addable.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {addable.map((c) => <button key={c.type} type="button" className="btn btn-sm min-h-9" onClick={() => st.counter([token.id], c.type, 1, c.icon)}>{c.icon} {c.type}</button>)}
              </div>
            )}
            {(token.net !== 0) && <p className="mt-1 text-xs text-muted">+1/+1 and -1/-1 counters cancel each other out.</p>}
          </section>

          <section aria-label="Attachments">
            <h3 className="label">Attachments</h3>
            {token.attachments.length === 0 && <p className="text-sm text-muted">Nothing attached.</p>}
            <ul className="space-y-1.5">
              {token.attachments.map((a) => (
                <li key={a.id} className="flex items-center gap-2 rounded-lg border border-line bg-card px-2 py-1.5">
                  <Paperclip className="size-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1"><b className="block truncate text-sm">{a.name}</b>{a.effect && <span className="block text-xs text-muted">{a.effect}</span>}</span>
                  <button type="button" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-black/5" aria-label={`Remove ${a.name}`} onClick={() => st.removeAttachment(token.id, a.id)}><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
            {token.attachments.length < 10 && (
              <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (!attName.trim()) return; st.addAttachment([token.id], { name: attName, effect: attEffect }); setAttName(""); setAttEffect(""); setFound(null); }}>
                <div className="flex gap-2">
                  <input className="input min-w-0 flex-1" placeholder="Aura or equipment name" aria-label="Attachment name" value={attName} onChange={(e) => setAttName(e.target.value)} maxLength={60} />
                  <button type="button" className="btn" onClick={search} disabled={!attName.trim() || searching === "busy"}>Look up</button>
                </div>
                <input className="input" placeholder="What it does (optional)" aria-label="Attachment effect" value={attEffect} onChange={(e) => setAttEffect(e.target.value)} maxLength={500} />
                {searching === "failed" && <p className="text-xs text-danger">Card lookup unavailable — you can still type the details in.</p>}
                {found && found.length === 0 && <p className="text-xs text-muted">No matching card. You can still add it by hand.</p>}
                {found && found.length > 0 && (
                  <ul className="max-h-40 space-y-1 overflow-y-auto">
                    {found.map((c) => <li key={c.id}><button type="button" className="w-full rounded-lg border border-line bg-card px-2 py-1.5 text-left text-xs hover:bg-[#f3eadb]" onClick={() => { setAttName(c.name); setAttEffect((c.oracle ?? "").slice(0, 500)); setFound(null); }}><b>{c.name}</b> <span className="text-muted">{c.typeLine}</span></button></li>)}
                  </ul>
                )}
                <button className="btn btn-primary w-full min-h-11" type="submit" disabled={!attName.trim()}>Attach</button>
              </form>
            )}
          </section>

          <div className="grid grid-cols-2 gap-2 border-t border-line pt-4">
            <button type="button" className="btn min-h-11" onClick={() => setArtOpen(true)}><ImageIcon className="size-4" />Change art</button>
            <button type="button" className="btn min-h-11" onClick={() => { st.duplicate(token.id); toast.say(`Added another ${token.name}`); }}><Copy className="size-4" />Make another</button>
            <button type="button" className="btn btn-danger col-span-2 min-h-11" data-testid="manage-kill" onClick={() => {
              const r = st.kill([token.id]);
              toast.say(r.fellOff ? `${token.name} died. ${r.fellOff} attached ${r.fellOff === 1 ? "card fell" : "cards fell"} off.` : `${token.name} went to the graveyard`);
              onClose();
            }}><Skull className="size-4" />Send to graveyard</button>
          </div>
        </div>
      </Modal>
      {artOpen && <ArtPicker name={token.name} current={token.imageUrl} onClose={() => setArtOpen(false)} onPick={(u) => { st.setArt([token.id], u); setArtOpen(false); }} />}
    </>
  );
}
