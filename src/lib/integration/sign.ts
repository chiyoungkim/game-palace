import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Shared by both apps (see INTEGRATION-CONTRACT.md). */
export const SIGNATURE_HEADER = "X-GP-Signature";
export const WINDOW_S = 300;
export const REPLAY_TTL_MS = 10 * 60_000;

/** The shared secret, or null when the integration is not configured (then everything is off). */
export const linkSecret = (): string | null => process.env.TALLY_LINK_SECRET?.trim() || null;
export const tallyBaseUrl = () => (process.env.TALLY_BASE_URL?.trim() || "https://tally.chiyoung.kim").replace(/\/+$/, "");

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");

const mac = (secret: string, t: number | string, method: string, pathWithQuery: string, body: string) =>
  createHmac("sha256", secret).update(`${t}.${method.toUpperCase()}.${pathWithQuery}.${sha256hex(body)}`).digest("hex");

const lastSigned = new Map<string, number>();

/**
 * Outgoing signature that never repeats: the receiver treats an identical (t, v1) as a replay, so a second identical
 * request (a retry, or the same body posted twice) inside the same second gets t bumped by one second.
 */
export function signRequestUnique(p: { secret: string; method: string; pathWithQuery: string; body?: string; now?: Date }): string {
  const key = `${p.method.toUpperCase()} ${p.pathWithQuery} ${sha256hex(p.body ?? "")}`;
  let t = Math.floor((p.now ?? new Date()).getTime() / 1000);
  const last = lastSigned.get(key);
  if (last != null && t <= last) t = last + 1;
  lastSigned.set(key, t);
  if (lastSigned.size > 500) for (const k of [...lastSigned.keys()].slice(0, 250)) lastSigned.delete(k);
  return signRequest({ ...p, now: new Date(t * 1000) });
}

/** Header value for an outgoing request. `pathWithQuery` is exactly what goes on the wire (e.g. "/api/x?y=1"). */
export function signRequest(p: { secret: string; method: string; pathWithQuery: string; body?: string; now?: Date }): string {
  const t = Math.floor((p.now ?? new Date()).getTime() / 1000);
  return `t=${t},v1=${mac(p.secret, t, p.method, p.pathWithQuery, p.body ?? "")}`;
}

export function parseSignature(header: string | null | undefined): { t: number; v1: string } | null {
  if (!header) return null;
  const parts = Object.fromEntries(header.split(",").map((kv) => { const i = kv.indexOf("="); return i < 0 ? ["", ""] : [kv.slice(0, i).trim(), kv.slice(i + 1).trim()]; }));
  if (!/^\d{1,12}$/.test(parts.t ?? "") || !/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) return null;
  return { t: Number(parts.t), v1: parts.v1 };
}

/** Remembers (t, v1) pairs for 10 minutes. In memory: per server instance, bounded by the 300 s window. */
export class ReplayCache {
  private seen = new Map<string, number>();
  /** true if this pair is new (and is now remembered) */
  remember(key: string, now: number): boolean {
    for (const [k, exp] of this.seen) if (exp <= now) this.seen.delete(k);
    if (this.seen.has(key)) return false;
    this.seen.set(key, now + REPLAY_TTL_MS);
    return true;
  }
  clear() { this.seen.clear(); }
}
export const replays = new ReplayCache();

/** Pure check: window + signature, no replay bookkeeping. */
export function signatureValid(p: { secret: string; header: string | null | undefined; method: string; pathWithQuery: string; rawBody: string; now?: Date }): { ok: true; t: number; v1: string } | { ok: false } {
  const sig = parseSignature(p.header);
  if (!sig) return { ok: false };
  const nowS = (p.now ?? new Date()).getTime() / 1000;
  if (Math.abs(nowS - sig.t) > WINDOW_S) return { ok: false };
  const want = Buffer.from(mac(p.secret, sig.t, p.method, p.pathWithQuery, p.rawBody), "hex");
  const got = Buffer.from(sig.v1, "hex");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false };
  return { ok: true, t: sig.t, v1: sig.v1 };
}

/** Full verification of an incoming request: window, signature, then replay. Never says why it failed. */
export async function verifyRequest(req: Request, opts: { secret: string; now?: Date; cache?: ReplayCache }): Promise<{ ok: true; rawBody: string } | { ok: false }> {
  const url = new URL(req.url);
  const rawBody = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
  const r = signatureValid({ secret: opts.secret, header: req.headers.get(SIGNATURE_HEADER), method: req.method, pathWithQuery: url.pathname + url.search, rawBody, now: opts.now });
  if (!r.ok) return { ok: false };
  if (!(opts.cache ?? replays).remember(`${r.t}.${r.v1}`, (opts.now ?? new Date()).getTime())) return { ok: false };
  return { ok: true, rawBody };
}
