import { beforeEach, describe, expect, it } from "vitest";
import { bggSearch, clearBggCache, clearBggSearchCache, matchTier, parseBggInput } from "@/lib/bgg";

const item = (id: number, name: string, type = "boardgame", alt = false, year = 2000) => `<item type="${type}" id="${id}"><name type="${alt ? "alternate" : "primary"}" value="${name}"/><yearpublished value="${year}"/></item>`;
const thing = (id: number, name: string, o: { type?: string; rated?: number; owned?: number; year?: number; alts?: string[]; base?: number } = {}) =>
  `<item type="${o.type ?? "boardgame"}" id="${id}"><thumbnail>https://t/${id}.jpg</thumbnail><image>https://i/${id}.jpg</image><name type="primary" value="${name}"/>${(o.alts ?? []).map((a) => `<name type="alternate" value="${a}"/>`).join("")}<yearpublished value="${o.year ?? 2000}"/><minplayers value="2"/><maxplayers value="4"/><playingtime value="30"/>${o.base ? `<link type="boardgameexpansion" id="${o.base}" value="Base" inbound="true"/>` : ""}<statistics><ratings><usersrated value="${o.rated ?? 0}"/><owned value="${o.owned ?? 0}"/></ratings></statistics></item>`;
const wrap = (x: string) => `<items>${x}</items>`;

/** Routes by URL; records every call. */
function mock(routes: { match: RegExp; responses: Response[] | (() => Response) }[]) {
  const urls: string[] = [];
  const fn = async (url: string) => {
    urls.push(decodeURIComponent(url));
    const r = routes.find((x) => x.match.test(decodeURIComponent(url)));
    if (!r) throw new Error("unexpected " + url);
    return typeof r.responses === "function" ? r.responses() : (r.responses.length > 1 ? r.responses.shift()! : r.responses[0].clone());
  };
  return { fn: fn as never, urls };
}
const ok = (xml: string) => new Response(xml, { status: 200 });
const opts = { sleep: async () => {}, delayMs: 0 };

beforeEach(() => { clearBggCache(); clearBggSearchCache(); });

describe("bgg input + tiers", () => {
  it("recognises links and bare ids", () => {
    expect(parseBggInput("https://boardgamegeek.com/boardgame/171/chess")).toEqual({ id: 171 });
    expect(parseBggInput("www.boardgamegeek.com/boardgameexpansion/300/x")).toEqual({ id: 300 });
    expect(parseBggInput("171")).toEqual({ id: 171 });
    expect(parseBggInput("chess")).toEqual({ text: "chess" });
    expect(parseBggInput("catan 2")).toEqual({ text: "catan 2" });
  });
  it("orders exact primary, exact alternate, prefix, whole word, other", () => {
    expect(matchTier("chess", "Chess").tier).toBe(0);
    expect(matchTier("chess", "Schach", ["Chess"])).toMatchObject({ tier: 1, alt: "Chess" });
    expect(matchTier("chess", "Chess Masters").tier).toBe(2);
    expect(matchTier("chess", "Dragon Chess").tier).toBe(3);
    expect(matchTier("chess", "Blitz Chessboard").tier).toBe(4);
    expect(matchTier("c++", "Learn C++ Now").tier).toBe(3);
  });
});

describe("bggSearch pipeline", () => {
  it("puts Chess (171) first among many partial matches, using usersrated", async () => {
    const noise = Array.from({ length: 50 }, (_, i) => item(1000 + i, `Chess Variant ${i}`));
    const m = mock([
      { match: /\/search.*exact=1/, responses: [ok(wrap(item(171, "Chess")))] },
      { match: /\/search/, responses: [ok(wrap(noise.join("") + item(171, "Chess") + item(5, "Dragon Chess")))] },
      { match: /\/thing/, responses: () => ok(wrap([thing(171, "Chess", { rated: 20000, owned: 90000, year: 1475 }), thing(5, "Dragon Chess", { rated: 900 }), ...Array.from({ length: 50 }, (_, i) => thing(1000 + i, `Chess Variant ${i}`, { rated: 10 + i }))].join(""))) },
    ]);
    const r = await bggSearch("chess", "tok", m.fn, opts);
    expect(r[0]).toMatchObject({ bggId: 171, name: "Chess", usersRated: 20000, thumbnailUrl: "https://t/171.jpg" });
    expect(r).toHaveLength(10);
    // within the "starts with" tier, the more rated variant comes first
    expect(r[1].name).toBe("Chess Variant 49");
    expect(m.urls[0]).toContain("exact=1");
    expect(m.urls[1]).not.toContain("exact=1");
    expect(m.urls.filter((u) => u.includes("/thing")).length).toBe(2); // 40 candidates = two batches of 20
    // cached: no new requests
    const before = m.urls.length;
    await bggSearch("  CHESS ", "tok", m.fn, opts);
    expect(m.urls.length).toBe(before);
  });

  it("a BGG link or bare id is one direct /thing lookup", async () => {
    const m = mock([{ match: /\/thing/, responses: () => ok(wrap(thing(171, "Chess"))) }]);
    const a = await bggSearch("https://boardgamegeek.com/boardgame/171/chess", "tok", m.fn, opts);
    expect(a.map((x) => x.bggId)).toEqual([171]);
    expect(m.urls).toHaveLength(1);
    expect(m.urls[0]).toContain("id=171");
    clearBggSearchCache();
    expect((await bggSearch("171", "tok", m.fn, opts))[0].name).toBe("Chess");
  });

  it("labels matches that came from an alternate name", async () => {
    const m = mock([
      { match: /\/search.*exact=1/, responses: [ok(wrap(item(7, "Schach", "boardgame", true)))] },
      { match: /\/search/, responses: [ok(wrap(item(7, "Schach", "boardgame", true) + item(8, "Chess Masters")))] },
      { match: /\/thing/, responses: () => ok(wrap(thing(7, "Schach Deluxe", { alts: ["Schach"], rated: 5 }) + thing(8, "Chess Masters", { rated: 9000 }))) },
    ]);
    const r = await bggSearch("schach", "tok", m.fn, opts);
    expect(r[0]).toMatchObject({ bggId: 7, alsoKnownAs: "Schach" });
    expect(r[1].alsoKnownAs).toBeUndefined();
  });

  it("ranks base games before expansions within a tier unless the query says expansion", async () => {
    const routes = () => [
      { match: /\/search.*exact=1/, responses: [ok(wrap(""))] },
      { match: /\/search/, responses: [ok(wrap(item(1, "Wing Base") + item(2, "Wing Expansion A", "boardgameexpansion")))] },
      { match: /\/thing/, responses: () => ok(wrap(thing(1, "Wing Base", { rated: 100 }) + thing(2, "Wing Expansion A", { type: "boardgameexpansion", rated: 99999, base: 1 }))) },
    ];
    const r = await bggSearch("wing", "tok", mock(routes()).fn, opts);
    expect(r.map((x) => x.bggId)).toEqual([1, 2]);
    expect(r[1]).toMatchObject({ isExpansion: true, baseBggIds: [1] });
    clearBggSearchCache();
    const r2 = await bggSearch("wing expansion", "tok", mock(routes()).fn, opts);
    expect(r2.map((x) => x.bggId)).toEqual([2, 1]);
  });

  it("retries once after a 202/429, then gives a friendly message", async () => {
    const sleeps: number[] = [];
    const o = { sleep: async (ms: number) => { sleeps.push(ms); }, delayMs: 0 };
    let n = 0;
    const flaky = mock([{ match: /\/thing/, responses: () => (n++ === 0 ? new Response("", { status: 429 }) : ok(wrap(thing(171, "Chess")))) }]);
    expect((await bggSearch("171", "tok", flaky.fn, o))[0].bggId).toBe(171);
    expect(sleeps).toEqual([2000]);
    clearBggCache(); clearBggSearchCache();
    const dead = mock([{ match: /\/thing/, responses: () => new Response("", { status: 202 }) }]);
    await expect(bggSearch("171", "tok", dead.fn, o)).rejects.toThrow(/busy right now/);
  });
});
