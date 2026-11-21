import type { StoreApi } from "zustand/vanilla";
import type { AppletSync, Json } from "./sync";

export interface BindConfig<S, V extends Json> {
  /** the persisted part of the state (field references are compared shallowly to detect changes) */
  select: (s: S) => V;
  /** turn what the server returned (or null for "nothing yet") into a state update */
  apply: (saved: V | null) => Partial<S>;
}

const shallowDiffers = (a: Json, b: Json) => {
  const ka = Object.keys(a);
  return ka.length !== Object.keys(b).length || ka.some((k) => a[k] !== b[k]);
};

/**
 * Zustand adapter for applet storage: loads `key` from the server into the store, then autosaves (debounced by the engine)
 * whenever the selected fields change. Nothing is written until the first load has finished, so defaults never
 * overwrite saved data. Returns `ready` (resolves after the first load) and `unbind`.
 */
export function bindStore<S, V extends Json>(sync: AppletSync, key: string, store: StoreApi<S>, cfg: BindConfig<S, V>): { ready: Promise<void>; unbind: () => void } {
  let last: V | null = null;
  let hydrated = false;
  let off = false;
  let applying = false;
  const unsub = store.subscribe((state) => {
    if (!hydrated || off || applying) return;
    const next = cfg.select(state);
    if (last && !shallowDiffers(last, next)) return;
    last = next;
    sync.save(key, next);
  });
  sync.onReload(key, (loaded) => {
    applying = true;
    try { store.setState(cfg.apply((loaded?.value as V | undefined) ?? null)); } finally { applying = false; }
    last = cfg.select(store.getState()); // what is now on screen is what the server has: nothing to save
  });
  const ready = (async () => {
    const loaded = await sync.load(key);
    if (off) return;
    store.setState(cfg.apply((loaded?.value as V | undefined) ?? null));
    last = cfg.select(store.getState());
    hydrated = true;
  })();
  return { ready, unbind: () => { off = true; unsub(); sync.onReload(key, undefined); } };
}
