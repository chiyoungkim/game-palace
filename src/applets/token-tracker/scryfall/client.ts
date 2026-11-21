import { useCallback, useSyncExternalStore } from "react";

const BASE = "/api/applets/token-tracker/scryfall";
export type ArtStatus = "loading" | "ready" | "none" | "failed";
export interface ArtEntry { status: ArtStatus; art: string | null; oracle: string | null }
export interface ArtCard { id: string; name: string; setName: string; typeLine: string; oracle: string | null; power: string | null; toughness: string | null; colors: string[]; art: string | null }

export const cleanTokenName = (name: string) => name.replace(/^\d+\/\d+\s+/, "").trim();

export class ArtError extends Error {}

export interface ArtClientOptions { fetchImpl?: typeof fetch; now?: () => number; gapMs?: number; backoffMs?: number }

/**
 * Looks up card art through the server proxy. One request at a time, a pause between them, each name looked up once
 * (the answer, including "none", is remembered for the session), and after a failure nothing else is sent for a while
 * so a Scryfall outage is not hammered. A failed name stays "failed" until `retry` is called.
 */
export function createArtClient(opts: ArtClientOptions = {}) {
  const f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = opts.now ?? Date.now;
  const gap = opts.gapMs ?? 150;
  const backoff = opts.backoffMs ?? 30_000;
  const entries = new Map<string, ArtEntry>();
  const listeners = new Set<() => void>();
  let chain: Promise<unknown> = Promise.resolve();
  let blockedUntil = 0;
  let version = 0;
  const emit = () => { version++; listeners.forEach((l) => l()); };
  const set = (k: string, e: ArtEntry) => { entries.set(k, e); emit(); };

  const call = async (params: Record<string, string>): Promise<ArtCard[]> => {
    if (now() < blockedUntil) throw new ArtError("backoff");
    let res: Response;
    try { res = await f(`${BASE}?${new URLSearchParams(params)}`); } catch { blockedUntil = now() + backoff; throw new ArtError("network"); }
    if (!res.ok) { if (res.status >= 500 || res.status === 429) blockedUntil = now() + backoff; throw new ArtError(`status ${res.status}`); }
    const body = (await res.json()) as { cards?: ArtCard[]; unavailable?: boolean };
    if (body.unavailable || !body.cards) { blockedUntil = now() + backoff; throw new ArtError("unavailable"); }
    return body.cards;
  };
  const queued = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn);
    chain = run.then(() => new Promise((r) => setTimeout(r, gap)), () => new Promise((r) => setTimeout(r, gap)));
    return run;
  };

  const resolve = async (name: string): Promise<ArtEntry> => {
    const clean = cleanTokenName(name);
    const tokens = await call({ endpoint: "search", kind: "token", q: clean });
    const hit = tokens.find((c) => c.art);
    if (hit) return { status: "ready", art: hit.art, oracle: hit.oracle };
    const named = await call({ endpoint: "named", q: clean }).catch((e: unknown) => { if (e instanceof ArtError && /status 40/.test(e.message)) return [] as ArtCard[]; throw e; });
    const alt = named.find((c) => c.art);
    return alt ? { status: "ready", art: alt.art, oracle: alt.oracle } : { status: "none", art: null, oracle: null };
  };

  const start = (name: string) => {
    const k = name.toLowerCase();
    set(k, { status: "loading", art: null, oracle: null });
    void queued(() => resolve(name)).then((e) => set(k, e), () => set(k, { status: "failed", art: null, oracle: null }));
  };

  return {
    /** current answer for a name; starts one lookup the first time it is asked */
    get(name: string): ArtEntry | undefined {
      const k = name.toLowerCase();
      if (!k.trim()) return undefined;
      const e = entries.get(k);
      if (!e) queueMicrotask(() => { if (!entries.has(k)) start(name); });
      return e ?? { status: "loading", art: null, oracle: null };
    },
    retry(name: string) {
      const k = name.toLowerCase();
      if (entries.get(k)?.status === "failed") { blockedUntil = 0; start(name); }
    },
    retryAllFailed() {
      blockedUntil = 0;
      for (const [k, e] of entries) if (e.status === "failed") start(k);
    },
    failedCount: () => [...entries.values()].filter((e) => e.status === "failed").length,
    search: (q: string, kind: "token" | "attachment") => queued(() => call({ endpoint: "search", kind, q })),
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    version: () => version,
    reset() { entries.clear(); blockedUntil = 0; emit(); },
  };
}

export type ArtClient = ReturnType<typeof createArtClient>;
let shared: ArtClient | null = null;
export const artClient = (): ArtClient => (shared ??= createArtClient());

/** Art for a token: an explicitly chosen image wins; otherwise it is resolved by name when drawn. */
export function useArt(name: string, explicit?: string) {
  const c = artClient();
  useSyncExternalStore(c.subscribe, c.version, c.version);
  const entry = explicit ? undefined : c.get(name);
  const retry = useCallback(() => c.retry(name), [c, name]);
  if (explicit) return { url: explicit, status: "ready" as ArtStatus, retry };
  return { url: entry?.art ?? null, status: (entry?.status ?? "loading") as ArtStatus, retry };
}

export function useFailedArtCount() {
  const c = artClient();
  useSyncExternalStore(c.subscribe, c.version, c.version);
  return c.failedCount();
}
