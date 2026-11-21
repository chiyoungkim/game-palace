/**
 * Server side of the Token Tracker's card-art lookups. NOT an open proxy: only two Scryfall endpoints can be reached
 * (a token/attachment name search and a fuzzy name lookup), the query text is cleaned, and the upstream URL is built here.
 * Upstream calls are serialized with >= 100 ms between them (Scryfall's request), identified with a User-Agent, and cached for 24 h.
 */
export const USER_AGENT = "GamePalace/1.0 (+https://game-palace.chiyoung.kim)";
export const MIN_GAP_MS = 100;
export const CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE = 500;

export interface ProxyCard { id: string; name: string; setName: string; typeLine: string; oracle: string | null; power: string | null; toughness: string | null; colors: string[]; art: string | null }
export type ProxyResult = { ok: true; cards: ProxyCard[] } | { ok: false; status: number; message: string };

interface Face { image_uris?: { art_crop?: string }; oracle_text?: string }
interface Raw { id?: string; name?: string; set_name?: string; type_line?: string; oracle_text?: string; power?: string; toughness?: string; colors?: string[]; image_uris?: { art_crop?: string }; card_faces?: Face[] }

export const trimCard = (c: Raw): ProxyCard => ({
  id: String(c.id ?? ""), name: String(c.name ?? ""), setName: String(c.set_name ?? ""), typeLine: String(c.type_line ?? ""),
  oracle: c.oracle_text ?? c.card_faces?.[0]?.oracle_text ?? null, power: c.power ?? null, toughness: c.toughness ?? null, colors: Array.isArray(c.colors) ? c.colors : [],
  art: c.image_uris?.art_crop ?? c.card_faces?.[0]?.image_uris?.art_crop ?? null,
});

/** letters, digits, space, apostrophe, hyphen, comma; max 60. Returns "" when nothing usable is left. */
export const cleanQuery = (q: string | null) => (q ?? "").replace(/[^\p{L}\p{N} '\-,]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export type Lookup = { endpoint: "search"; kind: "token" | "attachment"; q: string } | { endpoint: "named"; q: string };

/** Validates query parameters; returns null for anything outside the allowlist. */
export function parseLookup(params: URLSearchParams): Lookup | null {
  const q = cleanQuery(params.get("q"));
  if (!q) return null;
  const endpoint = params.get("endpoint");
  if (endpoint === "named") return { endpoint, q };
  if (endpoint === "search") {
    const kind = params.get("kind") ?? "token";
    if (kind !== "token" && kind !== "attachment") return null;
    return { endpoint, kind, q };
  }
  return null;
}

export const upstreamUrl = (l: Lookup): string => {
  if (l.endpoint === "named") return `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(l.q)}`;
  const type = l.kind === "token" ? "t:token" : "(t:aura or t:equipment)";
  return `https://api.scryfall.com/cards/search?q=${encodeURIComponent(`${l.q} ${type}`)}&unique=cards&order=released&dir=desc`;
};

export class ScryfallProxy {
  private cache = new Map<string, { at: number; cards: ProxyCard[] }>();
  private chain: Promise<unknown> = Promise.resolve();
  private lastCall = 0;
  private blockedUntil = 0;
  constructor(private readonly f: typeof fetch = (...a) => fetch(...a), private readonly now: () => number = Date.now, private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {}

  /** Serialize upstream calls and keep >= MIN_GAP_MS between them. */
  private gate<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const wait = this.lastCall + MIN_GAP_MS - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastCall = this.now();
      return fn();
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  async lookup(l: Lookup): Promise<ProxyResult & { cached?: boolean }> {
    const key = JSON.stringify(l);
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < CACHE_MS) return { ok: true, cards: hit.cards, cached: true };
    if (this.now() < this.blockedUntil) return { ok: false, status: 503, message: "Card art is busy right now. Try again in a minute." };
    try {
      const res = await this.gate(() => this.f(upstreamUrl(l), { headers: { "User-Agent": USER_AGENT, Accept: "application/json;q=0.9,*/*;q=0.8" }, signal: AbortSignal.timeout(8000) }));
      if (res.status === 404) return this.store(key, []); // "no match" is a real answer: cache it too
      if (res.status === 429 || res.status >= 500) { this.blockedUntil = this.now() + 30_000; return { ok: false, status: 503, message: "Card art is busy right now. Try again in a minute." }; }
      if (!res.ok) return { ok: false, status: 502, message: "Card art lookup failed." };
      const body = (await res.json()) as { data?: Raw[] } & Raw;
      const raw = l.endpoint === "named" ? [body] : (body.data ?? []).slice(0, 30);
      return this.store(key, raw.map(trimCard).filter((c) => c.name));
    } catch {
      return { ok: false, status: 503, message: "Couldn't reach the card art service." };
    }
  }

  private store(key: string, cards: ProxyCard[]): ProxyResult {
    if (this.cache.size >= MAX_CACHE) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, { at: this.now(), cards });
    return { ok: true, cards };
  }
}

let shared: ScryfallProxy | null = null;
export const scryfallProxy = () => (shared ??= new ScryfallProxy());
export const resetScryfallProxy = () => { shared = null; };
