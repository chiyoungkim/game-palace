export interface BggResult {
  bggId: number;
  name: string;
  minPlayers?: number;
  maxPlayers?: number;
  playTimeMinutes?: number;
  imageUrl?: string;
  description?: string;
  complexity?: number;
  /** BGG item type is boardgameexpansion */
  isExpansion?: boolean;
  /** bgg ids of base games (links type=boardgameexpansion with inbound=true) */
  baseBggIds?: number[];
  /** the base games named in those links */
  bases?: { id: number; name: string }[];
  year?: number;
  thumbnailUrl?: string;
  usersRated?: number;
  owned?: number;
  /** every alternate name BGG lists */
  altNames?: string[];
  /** set when the match came from an alternate name ("also known as ...") */
  alsoKnownAs?: string;
}

const decode = (s: string) =>
  s
    .replace(/&#10;/g, "\n")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** Parse the XML API2 `search` response into id/name pairs (alt = the matched name is an alternate name). */
export function parseBggSearch(xml: string): { bggId: number; name: string; year?: number; type?: string; alt?: boolean }[] {
  const out: { bggId: number; name: string; year?: number; type?: string; alt?: boolean }[] = [];
  const re = /<item([^>]*\sid="(\d+)"[^>]*)>([\s\S]*?)<\/item>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const name = /<name([^>]*)value="([^"]*)"/.exec(m[3]);
    const year = /<yearpublished[^>]*value="(\d+)"/.exec(m[3]);
    const type = /\stype="([^"]+)"/.exec(m[1])?.[1];
    if (name) out.push({ bggId: +m[2], name: decode(name[2]), year: year ? +year[1] : undefined, type, alt: /type="alternate"/.test(name[1]) });
  }
  return out;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Parse the XML API2 `thing` response into a game description. */
export function parseBggThing(xml: string): BggResult | null {
  const id = /<item[^>]*\sid="(\d+)"/.exec(xml);
  if (!id) return null;
  const attr = (tag: string) => {
    const m = new RegExp(`<${tag}[^>]*\\svalue="([^"]*)"`).exec(xml);
    return m ? m[1] : undefined;
  };
  const primary = /<name[^>]*type="primary"[^>]*value="([^"]*)"/.exec(xml) ?? /<name[^>]*value="([^"]*)"/.exec(xml);
  const num = (v?: string) => (v && +v > 0 ? Math.round(+v) : undefined);
  const image = /<image>\s*([^<\s]+)\s*<\/image>/.exec(xml) ?? /<thumbnail>\s*([^<\s]+)\s*<\/thumbnail>/.exec(xml);
  const desc = /<description>([\s\S]*?)<\/description>/.exec(xml);
  const weight = /<averageweight[^>]*value="([\d.]+)"/.exec(xml);
  const itemType = /<item[^>]*\stype="([^"]+)"/.exec(xml)?.[1];
  const baseBggIds = [...xml.matchAll(/<link[^>]*type="boardgameexpansion"[^>]*>/g)]
    .filter((m) => /inbound="true"/.test(m[0]))
    .map((m) => Number(/\sid="(\d+)"/.exec(m[0])?.[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  const bases = [...xml.matchAll(/<link[^>]*type="boardgameexpansion"[^>]*>/g)]
    .filter((m) => /inbound="true"/.test(m[0]))
    .map((m) => ({ id: Number(/\sid="(\d+)"/.exec(m[0])?.[1]), name: decode(/\svalue="([^"]*)"/.exec(m[0])?.[1] ?? "") }))
    .filter((b) => Number.isFinite(b.id) && b.id > 0);
  const thumb = /<thumbnail>\s*([^<\s]+)\s*<\/thumbnail>/.exec(xml);
  const altNames = [...xml.matchAll(/<name[^>]*type="alternate"[^>]*value="([^"]*)"/g)].map((x) => decode(x[1]));
  const intAttr = (tag: string) => {
    const v = attr(tag);
    return v && /^\d+$/.test(v) ? +v : undefined;
  };
  return {
    bggId: +id[1],
    year: intAttr("yearpublished"),
    thumbnailUrl: thumb?.[1],
    usersRated: intAttr("usersrated"),
    owned: intAttr("owned"),
    altNames,
    isExpansion: itemType === "boardgameexpansion",
    baseBggIds,
    bases,
    name: primary ? decode(primary[1]) : "Unknown",
    minPlayers: num(attr("minplayers")),
    maxPlayers: num(attr("maxplayers")),
    playTimeMinutes: num(attr("playingtime")),
    imageUrl: image?.[1],
    description: desc ? decode(decode(desc[1])).slice(0, 600) : undefined,
    complexity: weight && +weight[1] > 0 ? round2(Math.min(5, Math.max(1, +weight[1]))) : undefined,
  };
}

/** Parse a (possibly multi-item) `thing` response. */
export function parseBggThings(xml: string): BggResult[] {
  return xml
    .split(/(?=<item\s)/)
    .filter((c) => c.startsWith("<item"))
    .map(parseBggThing)
    .filter((x): x is BggResult => !!x);
}

/** BGG_API_BASE only exists so the end-to-end tests can point at a local fake; production never sets it. */
const base = () => process.env.BGG_API_BASE || "https://boardgamegeek.com/xmlapi2";

/** BGG kept answering 202/429 after the retry: callers stop what they are doing and say so. */
export class BggBusyError extends Error {
  constructor(message = "BoardGameGeek is busy right now. Wait a minute and try again, or paste a BoardGameGeek link.") {
    super(message);
    this.name = "BggBusyError";
  }
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** BGG answers 202 (still preparing) or 429 (slow down) when busy: retry once after 2 seconds, then give a friendly error. */
async function bggFetch(path: string, token: string, fetchFn: FetchFn = fetch, sleep: (ms: number) => Promise<void> = realSleep): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetchFn(`${base()}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (res.status === 202 || res.status === 429) {
      if (attempt === 0) { await sleep(2000); continue; }
      throw new BggBusyError();
    }
    if (!res.ok) throw new Error(`BoardGameGeek responded ${res.status}`);
    return res.text();
  }
  throw new BggBusyError("BoardGameGeek is busy right now. Wait a minute and try again.");
}

const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");

/** A BoardGameGeek link or a bare number is an exact lookup. */
export function parseBggInput(input: string): { id: number } | { text: string } {
  const t = input.trim();
  const url = /boardgamegeek\.com\/(?:boardgame|boardgameexpansion|boardgameaccessory|thing)\/(\d+)/i.exec(t);
  if (url) return { id: +url[1] };
  if (/^\d{1,8}$/.test(t)) return { id: +t };
  return { text: t };
}

/** 0 exact primary name, 1 exact alternate name, 2 starts with, 3 whole word, 4 other. */
export function matchTier(query: string, primary: string, alts: string[] = []): { tier: number; alt?: string } {
  const q = norm(query);
  if (!q) return { tier: 4 };
  const p = norm(primary);
  if (p === q) return { tier: 0 };
  const a = alts.find((x) => norm(x) === q);
  if (a) return { tier: 1, alt: a };
  if (p.startsWith(q)) return { tier: 2 };
  const word = new RegExp(`(^|[^\\p{L}\\p{N}])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u");
  if (word.test(p)) return { tier: 3 };
  return { tier: 4 };
}

/** Final order: match tier, then base games before expansions (unless the query says expansion), then popularity. */
export function rankBgg(query: string, things: BggResult[]): BggResult[] {
  const wantsExp = /expansion/i.test(query);
  const scored = things.map((t) => {
    const m = matchTier(query, t.name, t.altNames);
    return { t: { ...t, alsoKnownAs: m.tier === 1 ? m.alt : undefined }, tier: m.tier };
  });
  return scored
    .sort((a, b) =>
      a.tier - b.tier ||
      (wantsExp ? 0 : Number(!!a.t.isExpansion) - Number(!!b.t.isExpansion)) ||
      (b.t.usersRated ?? 0) - (a.t.usersRated ?? 0) ||
      (b.t.owned ?? 0) - (a.t.owned ?? 0) ||
      (b.t.year ?? 0) - (a.t.year ?? 0))
    .map((x) => x.t);
}

const searchCache = new Map<string, { at: number; data: BggResult[] }>();
export const clearBggSearchCache = () => searchCache.clear();

export interface BggSearchOpts {
  sleep?: (ms: number) => Promise<void>;
  delayMs?: number;
  now?: () => number;
}

/**
 * Find games on BGG. BGG's own search is unranked, so: exact + normal search, merge, take the 40 best name matches,
 * fetch their stats and order by match quality then popularity. Cached per query for 24 hours.
 */
export async function bggSearch(query: string, token: string, fetchFn: FetchFn = fetch, opts: BggSearchOpts = {}): Promise<BggResult[]> {
  const { sleep = realSleep, delayMs = 1100, now = Date.now } = opts;
  const key = norm(query);
  const hit = searchCache.get(key);
  if (hit && now() - hit.at < TTL) return hit.data;
  const input = parseBggInput(query);
  let results: BggResult[];
  if ("id" in input) {
    results = [...(await fetchBggThings([input.id], token, { fetchFn, sleep, delayMs, now })).values()];
  } else {
    const types = "type=boardgame,boardgameexpansion";
    const exact = parseBggSearch(await bggFetch(`/search?${types}&exact=1&query=${encodeURIComponent(input.text)}`, token, fetchFn, sleep));
    const loose = parseBggSearch(await bggFetch(`/search?${types}&query=${encodeURIComponent(input.text)}`, token, fetchFn, sleep));
    const byId = new Map<number, { bggId: number; name: string; alt?: boolean; tier: number }>();
    for (const f of [...exact, ...loose]) {
      const m = matchTier(input.text, f.name, f.alt ? [f.name] : []);
      const tier = f.alt && m.tier === 0 ? 1 : m.tier;
      const prev = byId.get(f.bggId);
      if (!prev || tier < prev.tier) byId.set(f.bggId, { bggId: f.bggId, name: f.name, alt: f.alt, tier });
    }
    const top = [...byId.values()].sort((a, b) => a.tier - b.tier || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, 40);
    if (top.length === 0) return [];
    const things = await fetchBggThings(top.map((t) => t.bggId), token, { fetchFn, sleep, delayMs, now });
    results = rankBgg(input.text, [...things.values()]);
  }
  results = results.slice(0, 10);
  searchCache.set(key, { at: now(), data: results });
  return results;
}

/** Exact (case-insensitive) name match from a search, so we never attach the wrong game. */
export async function bggFindByName(name: string, token: string, fetchFn: FetchFn = fetch): Promise<number | null> {
  const found = parseBggSearch(await bggFetch(`/search?type=boardgame&exact=1&query=${encodeURIComponent(name)}`, token, fetchFn));
  const hit = found.find((f) => f.name.toLowerCase() === name.trim().toLowerCase());
  return hit?.bggId ?? null;
}

const TTL = 24 * 3600_000;
const thingCache = new Map<number, { at: number; data: BggResult }>();
export const clearBggCache = () => thingCache.clear();

/** Fetch thing data in batches of at most 20 ids, politely spaced, with an in-memory cache. */
export async function fetchBggThings(
  ids: number[],
  token: string,
  opts: { fetchFn?: FetchFn; delayMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; /** skip the 24h cache and fetch fresh */ force?: boolean } = {},
): Promise<Map<number, BggResult>> {
  const { fetchFn = fetch, delayMs = 1100, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, force = false } = opts;
  const out = new Map<number, BggResult>();
  const missing: number[] = [];
  for (const id of new Set(ids)) {
    const hit = thingCache.get(id);
    if (!force && hit && now() - hit.at < TTL) out.set(id, hit.data);
    else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 20) {
    if (i > 0) await sleep(delayMs);
    const batch = missing.slice(i, i + 20);
    const xml = await bggFetch(`/thing?stats=1&id=${batch.join(",")}`, token, fetchFn, sleep);
    for (const r of parseBggThings(xml)) {
      out.set(r.bggId, r);
      thingCache.set(r.bggId, { at: now(), data: r });
    }
  }
  return out;
}

export interface FillableGame {
  minPlayers: number | null;
  maxPlayers: number | null;
  playTimeMinutes: number | null;
  complexity: number | null;
  description: string | null;
  imageUrl: string | null;
  yearPublished?: number | null;
}

/** Only fields the admin has not set are filled; existing values are never overwritten. */
export function mergeMissing(game: FillableGame, bgg: BggResult): Partial<FillableGame> {
  const patch: Partial<FillableGame> = {};
  if (game.minPlayers == null && bgg.minPlayers != null) patch.minPlayers = bgg.minPlayers;
  if (game.maxPlayers == null && bgg.maxPlayers != null) patch.maxPlayers = bgg.maxPlayers;
  if (game.playTimeMinutes == null && bgg.playTimeMinutes != null) patch.playTimeMinutes = bgg.playTimeMinutes;
  if (game.complexity == null && bgg.complexity != null) patch.complexity = bgg.complexity;
  if (!game.description?.trim() && bgg.description) patch.description = bgg.description;
  if (!game.imageUrl?.trim() && bgg.imageUrl) patch.imageUrl = bgg.imageUrl;
  if (game.yearPublished == null && bgg.year != null) patch.yearPublished = bgg.year;
  return patch;
}
