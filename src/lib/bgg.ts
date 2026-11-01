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
}

const decode = (s: string) =>
  s
    .replace(/&#10;/g, "\n")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** Parse the XML API2 `search` response into id/name pairs. */
export function parseBggSearch(xml: string): { bggId: number; name: string; year?: number }[] {
  const out: { bggId: number; name: string; year?: number }[] = [];
  const re = /<item[^>]*\sid="(\d+)"[^>]*>([\s\S]*?)<\/item>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const name = /<name[^>]*value="([^"]*)"/.exec(m[2]);
    const year = /<yearpublished[^>]*value="(\d+)"/.exec(m[2]);
    if (name) out.push({ bggId: +m[1], name: decode(name[1]), year: year ? +year[1] : undefined });
  }
  return out;
}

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
  return {
    bggId: +id[1],
    isExpansion: itemType === "boardgameexpansion",
    baseBggIds,
    name: primary ? decode(primary[1]) : "Unknown",
    minPlayers: num(attr("minplayers")),
    maxPlayers: num(attr("maxplayers")),
    playTimeMinutes: num(attr("playingtime")),
    imageUrl: image?.[1],
    description: desc ? decode(decode(desc[1])).slice(0, 600) : undefined,
    complexity: weight && +weight[1] > 0 ? Math.min(5, Math.max(1, Math.round(+weight[1]))) : undefined,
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

const BASE = "https://boardgamegeek.com/xmlapi2";

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

async function bggFetch(path: string, token: string, fetchFn: FetchFn = fetch): Promise<string> {
  const res = await fetchFn(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) throw new Error(`BoardGameGeek responded ${res.status}`);
  return res.text();
}

export async function bggSearch(query: string, token: string, fetchFn: FetchFn = fetch): Promise<BggResult[]> {
  const found = parseBggSearch(await bggFetch(`/search?type=boardgame&query=${encodeURIComponent(query)}`, token, fetchFn)).slice(0, 5);
  if (found.length === 0) return [];
  return parseBggThings(await bggFetch(`/thing?stats=1&id=${found.map((f) => f.bggId).join(",")}`, token, fetchFn));
}

/** Exact (case-insensitive) name match from a search, so we never attach the wrong game. */
export async function bggFindByName(name: string, token: string, fetchFn: FetchFn = fetch): Promise<number | null> {
  const found = parseBggSearch(await bggFetch(`/search?type=boardgame&exact=1&query=${encodeURIComponent(name)}`, token, fetchFn));
  const hit = found.find((f) => f.name.toLowerCase() === name.trim().toLowerCase());
  return hit?.bggId ?? null;
}

const thingCache = new Map<number, { at: number; data: BggResult }>();
const TTL = 24 * 3600_000;
export const clearBggCache = () => thingCache.clear();

/** Fetch thing data in batches of at most 20 ids, politely spaced, with an in-memory cache. */
export async function fetchBggThings(
  ids: number[],
  token: string,
  opts: { fetchFn?: FetchFn; delayMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<Map<number, BggResult>> {
  const { fetchFn = fetch, delayMs = 1100, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = opts;
  const out = new Map<number, BggResult>();
  const missing: number[] = [];
  for (const id of new Set(ids)) {
    const hit = thingCache.get(id);
    if (hit && now() - hit.at < TTL) out.set(id, hit.data);
    else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 20) {
    if (i > 0) await sleep(delayMs);
    const batch = missing.slice(i, i + 20);
    const xml = await bggFetch(`/thing?stats=1&id=${batch.join(",")}`, token, fetchFn);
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
  return patch;
}
