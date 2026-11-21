"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CONFLICT_TEXT, getSync, type AppletSync, type Json, type SyncState } from "./sync";

export function useSyncState(sync: AppletSync): SyncState {
  return useSyncExternalStore(sync.subscribe, sync.getState, sync.getState);
}

/**
 * One saved object per (applet, key): `[value, setValue, { ready, sync }]`. Loads from the server, autosaves ~800 ms after the last change.
 * Until `ready` the value is `initial` and edits are not saved.
 */
export function useAppletStore<T extends Json>(appletId: string, key: string, initial: T) {
  const sync = getSync(appletId);
  const [value, setLocal] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  const live = useRef(value);
  const initialRef = useRef(initial);

  useEffect(() => {
    let cancelled = false;
    setReady(false); // eslint-disable-line react-hooks/set-state-in-effect
    sync.onReload(key, (loaded) => { const v = (loaded?.value as T | undefined) ?? initialRef.current; live.current = v; setLocal(v); });
    sync.load(key).then((loaded) => {
      if (cancelled) return;
      const v = (loaded?.value as T | undefined) ?? initialRef.current;
      live.current = v; setLocal(v); setReady(true);
    }).catch(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; sync.onReload(key, undefined); };
  }, [sync, key]);

  const setValue = useCallback((next: T | ((prev: T) => T)) => {
    const v = typeof next === "function" ? (next as (p: T) => T)(live.current) : next;
    live.current = v;
    setLocal(v);
    if (ready) sync.save(key, v);
  }, [sync, key, ready]);

  return [value, setValue, { ready, sync }] as const;
}

const LABEL: Record<string, string> = { idle: "", loading: "Loading…", saving: "Saving…", saved: "Saved", offline: "Offline — retrying", error: "Couldn't save" };

/** Small status pill: Saved / Saving… / Offline — retrying / Conflict with Reload and Keep mine. */
export function SyncPill({ sync, onError }: { sync: AppletSync; onError?: (msg: string) => void }) {
  const s = useSyncState(sync);
  const [busy, setBusy] = useState(false);
  const run = async (mode: "reload" | "keep") => {
    setBusy(true);
    try { await Promise.all(s.conflicts.map((k) => sync.resolve(k, mode))); } catch (e) { onError?.(e instanceof Error ? e.message : "Couldn't resolve"); } finally { setBusy(false); }
  };
  if (s.status === "idle") return <span data-testid="sync-pill" data-status="idle" className="sr-only" aria-live="polite" />;
  if (s.status === "conflict") {
    return (
      <span data-testid="sync-pill" data-status="conflict" role="alert" className="inline-flex flex-wrap items-center gap-2 rounded-full bg-amber/20 px-3 py-1 text-xs font-medium text-walnut">
        {CONFLICT_TEXT} <button type="button" disabled={busy} onClick={() => run("reload")} className="rounded-full bg-white/70 px-2 py-0.5 font-semibold underline" data-testid="conflict-reload">Reload</button>
        <button type="button" disabled={busy} onClick={() => run("keep")} className="rounded-full bg-white/70 px-2 py-0.5 font-semibold underline" data-testid="conflict-keep">Keep mine</button>
      </span>
    );
  }
  const tone = s.status === "saved" ? "bg-moss/15 text-moss" : s.status === "offline" || s.status === "error" ? "bg-danger/10 text-danger" : "bg-black/5 text-muted";
  return <span data-testid="sync-pill" data-status={s.status} role="status" aria-live="polite" title={s.message ?? undefined} className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${tone}`}>{s.status === "error" && s.message ? s.message : LABEL[s.status]}</span>;
}
