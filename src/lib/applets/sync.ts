/**
 * Client-side sync engine for applet data. The SERVER is the source of truth: nothing is persisted in the browser
 * (a pending edit lives in memory only until the server has it, and is retried while the tab is open).
 */

export type SyncStatus = "idle" | "loading" | "saving" | "saved" | "offline" | "conflict" | "error";
export interface SyncState {
  status: SyncStatus;
  /** human-readable detail for "error" and "conflict" */
  message: string | null;
  /** keys currently in conflict */
  conflicts: string[];
}
export type Json = Record<string, unknown>;
export interface Loaded { value: Json; version: number }

export interface SyncOptions {
  debounceMs?: number;
  /** delays between retries while offline / rate limited (the last one repeats) */
  retryDelaysMs?: number[];
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

interface KeyState {
  version: number;
  pending: Json | null;
  timer: ReturnType<typeof setTimeout> | null;
  inflight: boolean;
  retries: number;
  conflict: boolean;
  offline: boolean;
  error: string | null;
  onReload?: (loaded: Loaded | null) => void;
}

export const CONFLICT_TEXT = "Updated on another device";

export class AppletSync {
  private keys = new Map<string, KeyState>();
  private listeners = new Set<() => void>();
  private state: SyncState = { status: "idle", message: null, conflicts: [] };
  private everSaved = false;
  private loading = 0;
  private disposed = false;
  private readonly debounceMs: number;
  private readonly retryDelays: number[];
  private readonly f: typeof fetch;
  private readonly base: string;

  constructor(public readonly appletId: string, opts: SyncOptions = {}) {
    this.debounceMs = opts.debounceMs ?? 800;
    this.retryDelays = opts.retryDelaysMs ?? [1000, 2000, 5000, 10000];
    this.f = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.base = opts.baseUrl ?? "/api/applets";
  }

  /* ---- observable state ---- */
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getState = (): SyncState => this.state;

  private k(key: string): KeyState {
    let s = this.keys.get(key);
    if (!s) { s = { version: 0, pending: null, timer: null, inflight: false, retries: 0, conflict: false, offline: false, error: null }; this.keys.set(key, s); }
    return s;
  }
  private url(key: string) { return `${this.base}/${encodeURIComponent(this.appletId)}/data/${encodeURIComponent(key)}`; }

  private recompute() {
    const all = [...this.keys.entries()];
    const conflicts = all.filter(([, s]) => s.conflict).map(([k]) => k);
    const err = all.find(([, s]) => s.error);
    const busy = all.some(([, s]) => s.timer || s.inflight || (s.pending && !s.conflict && !s.offline && !s.error));
    const offline = all.some(([, s]) => s.offline);
    let status: SyncStatus;
    let message: string | null = null;
    if (conflicts.length) { status = "conflict"; message = CONFLICT_TEXT; }
    else if (err) { status = "error"; message = err[1].error; }
    else if (offline) status = "offline";
    else if (busy) status = "saving";
    else if (this.loading > 0) status = "loading";
    else status = this.everSaved ? "saved" : "idle";
    const next: SyncState = { status, message, conflicts };
    const prev = this.state;
    if (prev.status === next.status && prev.message === next.message && prev.conflicts.join() === next.conflicts.join()) return;
    this.state = next;
    for (const l of this.listeners) l();
  }

  /* ---- reads ---- */

  /** The saved value, or null if nothing is saved yet. Throws on network trouble (the caller decides how to show it). */
  async load(key: string): Promise<Loaded | null> {
    this.loading++; this.recompute();
    try {
      const res = await this.f(this.url(key), { cache: "no-store" });
      if (res.status === 404) { this.k(key).version = 0; return null; }
      if (!res.ok) throw new Error(await this.messageOf(res));
      const body = (await res.json()) as { value: Json | null; version: number };
      if (body.value === null) { this.k(key).version = 0; return null; }
      this.k(key).version = body.version;
      return { value: body.value, version: body.version };
    } finally {
      this.loading--; this.recompute();
    }
  }

  /** Register what to do when "Reload" is chosen for a conflicted key (apply the server's copy to the screen). */
  onReload(key: string, fn: ((loaded: Loaded | null) => void) | undefined) { this.k(key).onReload = fn; }

  /* ---- writes ---- */

  /** Queue the latest value for a key. Calls within the debounce window collapse into one request. */
  save(key: string, value: Json) {
    if (this.disposed) return;
    const s = this.k(key);
    s.pending = value;
    s.error = null;
    if (s.conflict) { this.recompute(); return; } // held until the person chooses Reload or Keep mine
    if (s.offline) {
      // already in the retry cycle: the newest value waits for the scheduled retry (which must stay scheduled)
      if (!s.timer && !s.inflight) this.scheduleRetry(key, s);
      this.recompute();
      return;
    }
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => { s.timer = null; void this.send(key); }, this.debounceMs);
    this.recompute();
  }

  /** Send everything pending right now (used before leaving the page, and by tests). */
  async flush(): Promise<void> {
    await Promise.all([...this.keys.entries()].map(async ([key, s]) => {
      if (s.timer) { clearTimeout(s.timer); s.timer = null; }
      if (s.pending && !s.conflict) await this.send(key);
    }));
  }

  private scheduleRetry(key: string, s: KeyState) {
    const delay = this.retryDelays[Math.min(s.retries, this.retryDelays.length - 1)];
    s.retries++;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => { s.timer = null; void this.send(key); }, delay);
  }

  private async send(key: string) {
    const s = this.k(key);
    if (this.disposed || s.inflight || !s.pending || s.conflict) return;
    const value = s.pending;
    s.pending = null;
    s.inflight = true;
    this.recompute();
    let res: Response | null = null;
    try {
      res = await this.f(this.url(key), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value, expectedVersion: s.version }) });
    } catch {
      res = null;
    }
    s.inflight = false;
    if (!res || res.status >= 500 || res.status === 429) {
      // offline or temporarily unavailable: keep the edit (a newer one may already have replaced it) and retry
      s.pending = s.pending ?? value;
      s.offline = true;
      this.scheduleRetry(key, s);
    } else if (res.ok) {
      const body = (await res.json()) as { version: number };
      s.version = body.version;
      s.offline = false; s.retries = 0; s.error = null;
      this.everSaved = true;
      if (s.pending) { if (s.timer) clearTimeout(s.timer); s.timer = null; void this.send(key); }
    } else if (res.status === 409) {
      s.pending = s.pending ?? value;
      s.conflict = true; s.offline = false;
    } else {
      // 400/401/403/404/413: retrying will not help
      s.error = await this.messageOf(res);
      s.pending = null;
      s.offline = false;
    }
    this.recompute();
  }

  /** Delete a saved key (e.g. a deleted board). Pending edits for it are dropped. */
  async deleteKey(key: string): Promise<void> {
    const s = this.k(key);
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    s.pending = null; s.conflict = false; s.error = null; s.offline = false;
    this.recompute();
    const res = await this.f(this.url(key), { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(await this.messageOf(res));
    s.version = 0;
  }

  /**
   * Settle a conflict. "reload": take the server's copy (the on-screen handler is told) and drop the local edit.
   * "keep": adopt the server's version number and send the local edit over it.
   */
  async resolve(key: string, mode: "reload" | "keep"): Promise<void> {
    const s = this.k(key);
    if (!s.conflict) return;
    const res = await this.f(this.url(key), { cache: "no-store" });
    if (!res.ok && res.status !== 404) throw new Error(await this.messageOf(res));
    const body = res.ok ? ((await res.json()) as { value: Json | null; version: number }) : null;
    const server: Loaded | null = body && body.value !== null ? { value: body.value, version: body.version } : null;
    s.version = server?.version ?? 0;
    s.conflict = false;
    if (mode === "reload") {
      s.pending = null;
      s.onReload?.(server);
      this.recompute();
    } else {
      this.recompute();
      await this.send(key);
    }
  }

  /** Best effort when the page is going away: a keepalive request can outlive the tab. */
  flushOnExit() {
    for (const [key, s] of this.keys) {
      if (!s.pending || s.conflict || s.inflight) continue;
      const body = JSON.stringify({ value: s.pending, expectedVersion: s.version });
      try { void this.f(this.url(key), { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: body.length < 60_000 }); } catch { /* nothing more to do */ }
    }
  }

  dispose() {
    this.disposed = true;
    for (const s of this.keys.values()) if (s.timer) clearTimeout(s.timer);
  }

  private async messageOf(res: Response): Promise<string> {
    try { const j = (await res.json()) as { message?: string }; if (j.message) return j.message; } catch { /* not json */ }
    return `Couldn't save (${res.status}).`;
  }
}

/* One engine per applet per tab. */
const engines = new Map<string, AppletSync>();
export function getSync(appletId: string): AppletSync {
  let e = engines.get(appletId);
  if (!e) {
    e = new AppletSync(appletId);
    engines.set(appletId, e);
    if (typeof window !== "undefined") {
      const exit = () => e!.flushOnExit();
      window.addEventListener("pagehide", exit);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") exit(); });
    }
  }
  return e;
}
