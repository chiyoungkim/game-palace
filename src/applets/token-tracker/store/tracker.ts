import { createStore, type StoreApi } from "zustand/vanilla";
import type { AppletSync } from "@/lib/applets/sync";
import { bindStore } from "@/lib/applets/zustand";
import * as B from "../model/board";
import * as BD from "../model/boards";
import * as TP from "../model/templates";
import { DEFAULT_SETTINGS, sanitizeBoard, sanitizeCounterTypes, sanitizeSettings, sanitizeTemplates } from "../model/sanitize";
import { type BoardState, type CounterType, type Settings, type TokenTemplate } from "../model/types";
import { LIMITS } from "../model/types";
import type { Result } from "../model/templates";

type TokenSpec = Omit<TokenTemplate, "id"> & { id?: string };

export interface TrackerState {
  /** false until boards/settings/templates have loaded */
  ready: boolean;
  /** false while the active board is loading (after a switch) */
  boardReady: boolean;
  boards: BD.BoardsIndex;
  board: BoardState;
  settings: Settings;
  counterTypes: CounterType[];
  templates: TokenTemplate[];
  presetArt: Record<string, string>;
  /** UI only. Never saved. */
  selection: string[];
  loadError: string | null;
}

export interface TrackerActions {
  add: (spec: TokenSpec, quantity: unknown) => number;
  kill: (ids: string[]) => { count: number; fellOff: number };
  restore: (graveyardId: string) => void;
  clearGraveyard: () => void;
  clearBoard: () => void;
  duplicate: (id: string) => void;
  tap: (ids: string[], tapped: boolean) => void;
  toggleTap: (id: string) => void;
  newTurn: (ids: string[]) => void;
  splitTap: (ids: string[], n: number) => void;
  counter: (ids: string[], type: string, delta: number, icon?: string) => void;
  setCounter: (id: string, type: string, amount: unknown, icon?: string) => void;
  addAttachment: (ids: string[], a: { name: string; effect: string; imageUrl?: string }) => void;
  removeAttachment: (tokenId: string, attachmentId: string) => void;
  moveAttachment: (from: string, attachmentId: string, to: string) => void;
  setArt: (ids: string[], url: string | undefined) => void;
  select: (ids: string[]) => void;
  /** all selected -> deselect them, otherwise select them all */
  toggleSelection: (ids: string[]) => void;
  clearSelection: () => void;
  updateSettings: (p: Partial<Settings>) => void;
  addCounterType: (t: CounterType) => Result<null>;
  removeCounterType: (type: string) => void;
  addTemplate: (t: Omit<TokenTemplate, "id">) => Result<TokenTemplate[]>;
  updateTemplate: (id: string, p: Partial<Omit<TokenTemplate, "id">>) => Result<TokenTemplate[]>;
  removeTemplate: (id: string) => void;
  setPresetArt: (name: string, url: string | null) => void;
  createBoard: (name: string) => Result<null>;
  renameBoard: (id: string, name: string) => Result<null>;
  duplicateBoard: (id: string) => Result<null>;
  deleteBoard: (id: string) => void;
  switchBoard: (id: string) => void;
}
export type Tracker = TrackerState & TrackerActions;

export const initialState = (): TrackerState => ({
  ready: false, boardReady: false, boards: BD.defaultBoards(), board: B.emptyBoard(), settings: DEFAULT_SETTINGS,
  counterTypes: [], templates: [], presetArt: {}, selection: [], loadError: null,
});

export interface Persistence {
  /** save a whole board under another board's key (used by duplicate) */
  writeBoard: (boardId: string, board: BoardState) => void;
  dropBoard: (boardId: string) => void;
}

/** Pure store: all game logic lives in ../model, this only wires it to state. `persist` is optional so tests can run without a server. */
export function createTrackerStore(persist?: Persistence, seed?: Partial<TrackerState>): StoreApi<Tracker> {
  return createStore<Tracker>()((set, get) => {
    const edit = (fn: (b: BoardState) => BoardState) =>
      set((s) => { const board = fn(s.board); return board === s.board ? s : { board, selection: B.pruneSelection(board, s.selection) }; });
    return {
      ...initialState(),
      ...seed,
      add: (spec, quantity) => {
        const before = get().board.tokens.length;
        edit((b) => B.addTokens(b, spec, quantity));
        return get().board.tokens.length - before;
      },
      kill: (ids) => {
        let fellOff = 0; const before = get().board.tokens.length;
        edit((b) => { const r = B.killTokens(b, ids); fellOff = r.fellOff; return { tokens: r.tokens, graveyard: r.graveyard }; });
        return { count: before - get().board.tokens.length, fellOff };
      },
      restore: (id) => edit((b) => B.restoreFromGraveyard(b, id)),
      clearGraveyard: () => edit(B.clearGraveyard),
      clearBoard: () => edit(B.clearBoard),
      duplicate: (id) => edit((b) => B.duplicateToken(b, id)),
      tap: (ids, tapped) => edit((b) => B.setTapped(b, ids, tapped)),
      toggleTap: (id) => edit((b) => B.toggleTap(b, id)),
      newTurn: (ids) => edit((b) => B.newTurn(b, ids)),
      splitTap: (ids, n) => edit((b) => B.splitTap(b, ids, n)),
      counter: (ids, type, delta, icon) => edit((b) => B.adjustCounter(b, ids, type, delta, icon)),
      setCounter: (id, type, amount, icon) => edit((b) => B.setCounterAmount(b, id, type, amount, icon)),
      addAttachment: (ids, a) => edit((b) => B.addAttachment(b, ids, a)),
      removeAttachment: (t, a) => edit((b) => B.removeAttachment(b, t, a)),
      moveAttachment: (f, a, t) => edit((b) => B.moveAttachment(b, f, a, t)),
      setArt: (ids, url) => edit((b) => B.setArt(b, ids, url)),
      select: (ids) => set((s) => ({ selection: B.pruneSelection(s.board, ids) })),
      toggleSelection: (ids) => set((s) => {
        const all = ids.length > 0 && ids.every((i) => s.selection.includes(i));
        return { selection: all ? s.selection.filter((x) => !ids.includes(x)) : B.pruneSelection(s.board, [...new Set([...s.selection, ...ids])]) };
      }),
      clearSelection: () => set((s) => (s.selection.length ? { selection: [] } : s)),
      updateSettings: (p) => set((s) => ({ settings: sanitizeSettings({ ...s.settings, ...p }) })),
      addCounterType: (t) => {
        const name = t.type.trim();
        if (!name) return { ok: false, error: "Give the counter a name." };
        const all = [...get().counterTypes.map((c) => c.type), "+1/+1", "-1/-1", "loyalty", "charge", "energy", "poison", "treasure", "food"];
        if (all.some((n) => n.toLowerCase() === name.toLowerCase())) return { ok: false, error: `There is already a counter called "${name}".` };
        if (get().counterTypes.length >= LIMITS.maxCounterTypes) return { ok: false, error: "That's the most counter types you can keep." };
        set((s) => ({ counterTypes: [...s.counterTypes, { type: name.slice(0, 30), icon: t.icon.trim().slice(0, 4) || "📍", color: t.color }] }));
        return { ok: true, value: null };
      },
      removeCounterType: (type) => set((s) => ({ counterTypes: s.counterTypes.filter((c) => c.type !== type) })),
      addTemplate: (t) => { const r = TP.addTemplate(get().templates, t); if (r.ok) set({ templates: r.value }); return r; },
      updateTemplate: (id, p) => { const r = TP.updateTemplate(get().templates, id, p); if (r.ok) set({ templates: r.value }); return r; },
      removeTemplate: (id) => set((s) => ({ templates: TP.removeTemplate(s.templates, id) })),
      setPresetArt: (name, url) => set((s) => {
        const next = { ...s.presetArt };
        if (url) next[name] = url; else delete next[name];
        return { presetArt: next };
      }),
      createBoard: (name) => {
        const r = BD.addBoard(get().boards, name);
        if (!r.ok) return r;
        set({ boards: r.value.index, board: B.emptyBoard(), boardReady: false, selection: [] });
        return { ok: true, value: null };
      },
      renameBoard: (id, name) => { const r = BD.renameBoard(get().boards, id, name); if (!r.ok) return r; set({ boards: r.value }); return { ok: true, value: null }; },
      duplicateBoard: (id) => {
        const s = get();
        const src = id === s.boards.activeId ? s.board : null;
        const r = BD.addBoard(s.boards, BD.copyName(s.boards, id));
        if (!r.ok) return r;
        // only the active board is in memory; duplicating another one starts from the active copy of it after a switch
        const board = src ? { tokens: src.tokens.map((t) => ({ ...t, attachments: t.attachments.map((a) => ({ ...a })) })), graveyard: [] } : B.emptyBoard();
        persist?.writeBoard(r.value.id, board);
        set({ boards: r.value.index, board, boardReady: true, selection: [] });
        return { ok: true, value: null };
      },
      deleteBoard: (id) => {
        const s = get();
        if (id === BD.MAIN_ID) return;
        persist?.dropBoard(id);
        const boards = BD.removeBoard(s.boards, id);
        if (boards.activeId !== s.boards.activeId) set({ boards, board: B.emptyBoard(), boardReady: false, selection: [] });
        else set({ boards });
      },
      switchBoard: (id) => {
        const s = get();
        if (id === s.boards.activeId) return;
        const boards = BD.switchBoard(s.boards, id);
        if (boards !== s.boards) set({ boards, board: B.emptyBoard(), boardReady: false, selection: [] });
      },
    };
  });
}

/** Connects a tracker store to the server: loads everything, autosaves changes, follows the active board. */
export function connectTracker(sync: AppletSync, store: StoreApi<Tracker>): () => void {
  const bindings: { unbind: () => void }[] = [];
  let boardBinding: { unbind: () => void } | null = null;
  let boundId: string | null = null;
  let dead = false;

  const fail = (e: unknown) => { if (!dead) store.setState({ loadError: e instanceof Error ? e.message : "Couldn't load your saved tokens." }); };

  const bindBoard = (id: string) => {
    boardBinding?.unbind();
    boundId = id;
    let held = { tokens: store.getState().board.tokens, graveyard: store.getState().board.graveyard };
    const b = bindStore(sync, BD.keyFor(id), store, {
      // while another board is loading the (empty) placeholder must never be saved over it
      select: (s) => { if (s.boardReady && s.boards.activeId === id) held = { tokens: s.board.tokens, graveyard: s.board.graveyard }; return held as never; },
      apply: (saved) => ({ board: sanitizeBoard(saved), boardReady: true, selection: [] }),
    });
    boardBinding = b;
    b.ready.catch(fail);
  };

  const base = [
    bindStore(sync, "boards", store, { select: (s) => ({ boards: s.boards.boards, activeId: s.boards.activeId }) as never, apply: (v) => ({ boards: BD.sanitizeBoards(v) }) }),
    bindStore(sync, "settings", store, { select: (s) => ({ ...s.settings }), apply: (v) => ({ settings: sanitizeSettings(v) }) }),
    bindStore(sync, "counterTypes", store, { select: (s) => ({ types: s.counterTypes }) as never, apply: (v) => ({ counterTypes: sanitizeCounterTypes(v).types }) }),
    bindStore(sync, "templates", store, { select: (s) => ({ templates: s.templates, presetArt: s.presetArt }) as never, apply: (v) => { const t = sanitizeTemplates(v); return { templates: t.templates, presetArt: t.presetArt }; } }),
  ];
  bindings.push(...base);
  Promise.all(base.map((b) => b.ready)).then(() => {
    if (dead) return;
    store.setState({ ready: true });
    bindBoard(store.getState().boards.activeId);
  }).catch(fail);

  const unsub = store.subscribe((s) => {
    if (!s.ready || dead || s.boards.activeId === boundId) return;
    void sync.flush().finally(() => { if (!dead && store.getState().boards.activeId !== boundId) bindBoard(store.getState().boards.activeId); });
  });
  return () => { dead = true; unsub(); boardBinding?.unbind(); bindings.forEach((b) => b.unbind()); };
}

