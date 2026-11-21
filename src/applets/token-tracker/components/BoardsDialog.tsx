"use client";

import { Check, Copy, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { MAIN_ID } from "../model/boards";
import type { Tracker } from "../store/tracker";
import { useConfirm, useToast } from "./feedback";
import { Modal } from "./Modal";

/** Saved boards: switch, create, rename, duplicate the open board, delete. "Main" always exists. */
export function BoardsDialog({ store, onClose }: { store: StoreApi<Tracker>; onClose: () => void }) {
  const boards = useStore(store, (s) => s.boards);
  const [name, setName] = useState("");
  const [rename, setRename] = useState<{ id: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const st = store.getState();
  const fail = (r: { ok: boolean; error?: string }) => { if (!r.ok) setError(r.error ?? "Couldn't do that."); else setError(null); return r.ok; };

  return (
    <Modal title="Boards" onClose={onClose}>
      <ul className="space-y-2" data-testid="board-list">
        {boards.boards.map((b) => {
          const active = b.id === boards.activeId;
          return (
            <li key={b.id} className={`rounded-lg border-2 px-3 py-2 ${active ? "border-brand bg-brand/5" : "border-line bg-card"}`} data-testid="board-row" data-active={active}>
              {rename?.id === b.id ? (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (fail(st.renameBoard(b.id, rename.value))) setRename(null); }}>
                  <input className="input min-w-0 flex-1" aria-label="Board name" value={rename.value} maxLength={40} autoFocus onChange={(e) => setRename({ id: b.id, value: e.target.value })} />
                  <button className="btn btn-primary" type="submit"><Check className="size-4" />Save</button>
                </form>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="min-h-11 min-w-0 flex-1 truncate text-left font-medium" onClick={() => { st.switchBoard(b.id); onClose(); }} data-testid="board-switch">{b.name}{active && <span className="badge ml-2">open</span>}</button>
                  <button type="button" className="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label={`Rename ${b.name}`} onClick={() => setRename({ id: b.id, value: b.name })}><Pencil className="size-4" /></button>
                  {active && <button type="button" className="grid size-11 place-items-center rounded-full hover:bg-black/5" aria-label={`Duplicate ${b.name}`} data-testid="board-duplicate" onClick={() => { if (fail(st.duplicateBoard(b.id))) { toast.say(`Copied ${b.name}`); onClose(); } }}><Copy className="size-4" /></button>}
                  {b.id !== MAIN_ID && <button type="button" className="grid size-11 place-items-center rounded-full text-danger hover:bg-danger/10" aria-label={`Delete ${b.name}`} data-testid="board-delete" onClick={async () => { if (await confirm({ title: `Delete "${b.name}"?`, body: "Its tokens are deleted for good.", confirm: "Delete board", danger: true })) { st.deleteBoard(b.id); toast.say(`Deleted ${b.name}`); } }}><Trash2 className="size-4" /></button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (fail(st.createBoard(name))) { setName(""); onClose(); } }}>
        <input className="input min-w-0 flex-1" placeholder="New board name" aria-label="New board name" value={name} maxLength={40} onChange={(e) => { setName(e.target.value); setError(null); }} data-testid="board-name" />
        <button className="btn btn-primary min-h-11" type="submit" data-testid="board-create">Create</button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm font-medium text-danger" data-testid="board-error">{error}</p>}
      <p className="mt-3 text-xs text-muted">Duplicating copies the open board&apos;s tokens (without the graveyard) into a new board.</p>
    </Modal>
  );
}
