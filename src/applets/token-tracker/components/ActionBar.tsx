"use client";

import { MoreHorizontal, RotateCcw, RotateCw, Skull, SunMedium, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { bulkLabel } from "../model/labels";
import { dyingIds, pruneSelection, targetIds } from "../model/board";
import type { Tracker } from "../store/tracker";
import { useConfirm, useToast } from "./feedback";

/** Bulk actions. They act on the selection when there is one, otherwise on every token; the labels say which. */
export function ActionBar({ store }: { store: StoreApi<Tracker> }) {
  const board = useStore(store, (s) => s.board);
  const selection = useStore(store, (s) => s.selection);
  const toast = useToast();
  const confirm = useConfirm();
  const [menu, setMenu] = useState(false);
  const sel = pruneSelection(board, selection).length;
  const n = board.tokens.length;
  const dying = dyingIds(board);
  const st = store.getState();
  const ids = () => targetIds(store.getState().board, store.getState().selection);
  if (n === 0) return null;
  const btn = "btn min-h-11 !px-3 !text-[13px]";
  return (
    <div className="space-y-2" data-testid="action-bar">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} data-testid="bulk-tap" onClick={() => { const t = ids(); st.tap(t, true); toast.say(`Tapped ${t.length}`); }}><RotateCw className="size-4" aria-hidden />{bulkLabel("Tap", sel)}</button>
        <button type="button" className={btn} data-testid="bulk-untap" onClick={() => { const t = ids(); st.tap(t, false); toast.say(`Untapped ${t.length}`); }}><RotateCcw className="size-4" aria-hidden />{bulkLabel("Untap", sel)}</button>
        <button type="button" className={btn} data-testid="bulk-turn" onClick={() => { const t = ids(); st.newTurn(t); toast.say(`New turn for ${t.length}`); }}><SunMedium className="size-4" aria-hidden />{sel > 0 ? `New turn for ${sel} selected` : "New turn (untap all)"}</button>
        <button type="button" className={`${btn} btn-danger`} data-testid="bulk-kill" onClick={async () => {
          const t = ids();
          if (!(await confirm({ title: sel > 0 ? `Send ${t.length} selected to the graveyard?` : `Send all ${t.length} tokens to the graveyard?`, body: "They can be restored from the graveyard (without counters or attachments).", confirm: "Send them", danger: true }))) return;
          const r = store.getState().kill(t);
          toast.say(`${r.count} went to the graveyard`);
        }}><Skull className="size-4" aria-hidden />{sel > 0 ? `Send ${sel} selected to graveyard` : "Send all to graveyard"}</button>
        {sel > 0
          ? <button type="button" className={btn} data-testid="clear-selection" onClick={() => st.clearSelection()}><X className="size-4" aria-hidden />Clear selection</button>
          : <button type="button" className={btn} data-testid="select-all" onClick={() => st.select(board.tokens.map((t) => t.id))}>Select all</button>}
        <div className="relative">
          <button type="button" className={btn} aria-label="More actions" aria-expanded={menu} data-testid="more-actions" onClick={() => setMenu(!menu)}><MoreHorizontal className="size-4" aria-hidden /></button>
          {menu && (
            <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-line bg-paper p-1 shadow-lg">
              <button type="button" className="btn btn-danger w-full justify-start" data-testid="clear-board" onClick={async () => {
                setMenu(false);
                if (!(await confirm({ title: "Clear board (no graveyard)?", body: "Every token is deleted for good and nothing goes to the graveyard. To keep them restorable, use “Send all to graveyard” instead.", confirm: "Clear board", danger: true }))) return;
                store.getState().clearBoard(); toast.say("Board cleared");
              }}><Trash2 className="size-4" aria-hidden />Clear board (no graveyard)</button>
            </div>
          )}
        </div>
      </div>
      {dying.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger" data-testid="dying-banner">
          {dying.length} {dying.length === 1 ? "token has" : "tokens have"} 0 toughness.
          <button type="button" className="btn btn-sm btn-danger" onClick={() => { st.kill(dying); toast.say(`${dying.length} died`); }}>Send to graveyard</button>
        </div>
      )}
    </div>
  );
}
