import { describe, expect, it, vi } from "vitest";
import { CACHE_MS, MIN_GAP_MS, ScryfallProxy, USER_AGENT, cleanQuery, parseLookup, trimCard, upstreamUrl } from "@/lib/applets/scryfall-proxy";
import { createArtClient } from "@/applets/token-tracker/scryfall/client";

const card = { id: "1", name: "Soldier", set_name: "Set", type_line: "Token Creature — Soldier", oracle_text: "", power: "1", toughness: "1", colors: ["W"], image_uris: { art_crop: "https://cards.scryfall.io/art.jpg" } };
const params = (o: Record<string, string>) => new URLSearchParams(o);

describe("Scryfall proxy: not an open proxy", () => {
  it("only two endpoints with fixed kinds; anything else is rejected", () => {
    expect(parseLookup(params({ endpoint: "search", q: "soldier" }))).toEqual({ endpoint: "search", kind: "token", q: "soldier" });
    expect(parseLookup(params({ endpoint: "search", kind: "attachment", q: "sword" }))).toMatchObject({ kind: "attachment" });
    expect(parseLookup(params({ endpoint: "named", q: "soldier" }))).toEqual({ endpoint: "named", q: "soldier" });
    for (const bad of [{ endpoint: "autocomplete", q: "x" }, { endpoint: "cards/random", q: "x" }, { endpoint: "search" }, { q: "x" }, { endpoint: "search", kind: "all", q: "x" }, { endpoint: "https://evil.example/", q: "x" }, { endpoint: "search", q: "   " }, { endpoint: "search", q: "@@@" }]) {
      expect(parseLookup(params(bad as Record<string, string>)), JSON.stringify(bad)).toBeNull();
    }
  });
  it("cleans the query so it can't smuggle operators or paths", () => {
    expect(cleanQuery("Soldier t:creature (o:\"x\") /../ & ?a=b")).toBe("Soldier t creature o x a b");
    expect(cleanQuery("x".repeat(200))).toHaveLength(60);
    expect(cleanQuery(null)).toBe("");
  });
  it("upstream URLs are always api.scryfall.com with the type filter we choose", () => {
    const u = new URL(upstreamUrl({ endpoint: "search", kind: "token", q: "soldier" }));
    expect(u.host).toBe("api.scryfall.com"); expect(u.pathname).toBe("/cards/search"); expect(u.searchParams.get("q")).toBe("soldier t:token");
    expect(upstreamUrl({ endpoint: "search", kind: "attachment", q: "sword" })).toContain(encodeURIComponent("(t:aura or t:equipment)"));
    expect(new URL(upstreamUrl({ endpoint: "named", q: "soldier" })).pathname).toBe("/cards/named");
  });
  it("trims cards to what the app needs", () => {
    expect(trimCard(card)).toEqual({ id: "1", name: "Soldier", setName: "Set", typeLine: "Token Creature — Soldier", oracle: "", power: "1", toughness: "1", colors: ["W"], art: "https://cards.scryfall.io/art.jpg" });
    expect(trimCard({ name: "DFC", card_faces: [{ image_uris: { art_crop: "https://x/face.jpg" }, oracle_text: "t" }] }).art).toBe("https://x/face.jpg");
  });
});

describe("Scryfall proxy behaviour", () => {
  const mk = () => {
    let t = 1_000_000; const times: number[] = [];
    const f = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => { times.push(t); void url; void init; return Response.json({ data: [card] }); });
    const proxy = new ScryfallProxy(f as unknown as typeof fetch, () => t, async (ms) => { t += ms; });
    return { proxy, f, times, advance: (ms: number) => { t += ms; } };
  };
  it("sends the User-Agent and Accept headers", async () => {
    const { proxy, f } = mk();
    await proxy.lookup({ endpoint: "search", kind: "token", q: "soldier" });
    const init = f.mock.calls[0][1] as RequestInit;
    expect(init.headers).toMatchObject({ "User-Agent": USER_AGENT });
    expect((init.headers as Record<string, string>).Accept).toMatch(/json/);
    expect(USER_AGENT).toBe("GamePalace/1.0 (+https://game-palace.chiyoung.kim)");
  });
  it("waits at least 100 ms between upstream calls, even when requests arrive together", async () => {
    const { proxy, times } = mk();
    await Promise.all(["a", "b", "c", "d"].map((q) => proxy.lookup({ endpoint: "search", kind: "token", q })));
    expect(times).toHaveLength(4);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(MIN_GAP_MS);
  });
  it("caches for 24 h (same lookup = one upstream call), then refetches", async () => {
    const { proxy, f, advance } = mk();
    const l = { endpoint: "search", kind: "token", q: "soldier" } as const;
    await proxy.lookup(l); const second = await proxy.lookup(l);
    expect(f).toHaveBeenCalledTimes(1); expect(second).toMatchObject({ ok: true, cached: true });
    advance(CACHE_MS + 1); await proxy.lookup(l);
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("caches 'no match' (404), does not cache failures, and backs off 30 s after 5xx/429", async () => {
    let t = 1_000_000; let mode: "404" | "500" | "ok" = "404";
    const f = vi.fn(async () => (mode === "404" ? new Response("{}", { status: 404 }) : mode === "500" ? new Response("x", { status: 500 }) : Response.json({ data: [card] })));
    const proxy = new ScryfallProxy(f as unknown as typeof fetch, () => t, async (ms) => { t += ms; });
    const l = { endpoint: "search", kind: "token", q: "nothing" } as const;
    expect(await proxy.lookup(l)).toMatchObject({ ok: true, cards: [] }); await proxy.lookup(l);
    expect(f).toHaveBeenCalledTimes(1);
    mode = "500"; expect(await proxy.lookup({ endpoint: "search", kind: "token", q: "other" })).toMatchObject({ ok: false, status: 503 });
    mode = "ok"; const n = f.mock.calls.length;
    expect(await proxy.lookup({ endpoint: "search", kind: "token", q: "again" })).toMatchObject({ ok: false });
    expect(f.mock.calls.length).toBe(n);
    t += 31_000;
    expect(await proxy.lookup({ endpoint: "search", kind: "token", q: "again" })).toMatchObject({ ok: true });
  });
  it("network errors are reported, not thrown", async () => {
    const proxy = new ScryfallProxy((async () => { throw new Error("down"); }) as unknown as typeof fetch, () => 1, async () => {});
    expect(await proxy.lookup({ endpoint: "named", q: "x" })).toMatchObject({ ok: false, status: 503 });
  });
});

describe("Scryfall route", () => {
  it("is signed-in only and rejects lookups outside the allowlist", async () => {
    vi.resetModules();
    vi.doMock("@/lib/applets/api", async (orig) => {
      const real = await orig<typeof import("@/lib/applets/api")>();
      return { ...real, appletUser: vi.fn(async () => { throw new (await import("@/lib/applets/data")).AppletError(401, "unauthorized", "Please sign in."); }) };
    });
    const { GET } = await import("@/app/api/applets/token-tracker/scryfall/route");
    expect((await GET(new Request("http://x/api?endpoint=search&q=soldier"))).status).toBe(401);
    vi.doUnmock("@/lib/applets/api");
    vi.resetModules();
    vi.doMock("@/lib/applets/api", async (orig) => ({ ...(await orig<typeof import("@/lib/applets/api")>()), appletUser: vi.fn(async () => ({ id: 1, role: "visitor" })) }));
    const route = await import("@/app/api/applets/token-tracker/scryfall/route");
    expect((await route.GET(new Request("http://x/api?endpoint=autocomplete&q=soldier"))).status).toBe(400);
    expect((await route.GET(new Request("http://x/api?q=soldier"))).status).toBe(400);
    vi.doUnmock("@/lib/applets/api");
  });
});

describe("art client (browser side): status never lies, one fetch per name, back-off, retry", () => {
  const ok = (cards: unknown[]) => Response.json({ cards });
  const tick = () => new Promise((r) => setTimeout(r, 30));
  it("with art -> 'ready'; no art anywhere -> 'none' (not a failure)", async () => {
    const f = vi.fn(async (u: RequestInfo | URL) => (String(u).includes("endpoint=search") ? ok([{ id: "1", name: "Soldier", art: "https://a/b.jpg", oracle: null }]) : ok([])));
    const c = createArtClient({ fetchImpl: f as unknown as typeof fetch, gapMs: 1 });
    c.get("1/1 Soldier"); await tick();
    expect(c.get("1/1 Soldier")).toMatchObject({ status: "ready", art: "https://a/b.jpg" });
    const none = createArtClient({ fetchImpl: (async () => ok([])) as unknown as typeof fetch, gapMs: 1 });
    none.get("Zzz"); await tick(); await tick();
    expect(none.get("Zzz")?.status).toBe("none");
  });
  it("strips the leading P/T from preset names and looks each name up once", async () => {
    const f = vi.fn(async () => ok([{ id: "1", name: "Soldier", art: "https://a/b.jpg" }]));
    const c = createArtClient({ fetchImpl: f as unknown as typeof fetch, gapMs: 1 });
    c.get("1/1 Soldier"); c.get("1/1 Soldier"); c.get("1/1 soldier"); await tick();
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls as unknown as [string][])[0][0])).toContain("q=Soldier");
  });
  it("failure -> 'failed' ('Art unavailable — retry'), no hammering during back-off, retry works", async () => {
    let up = false;
    const f = vi.fn(async () => (up ? ok([{ id: "1", name: "S", art: "https://a/b.jpg" }]) : Response.json({ unavailable: true })));
    const c = createArtClient({ fetchImpl: f as unknown as typeof fetch, gapMs: 1, now: () => 0, backoffMs: 30_000 });
    for (const n of ["A", "B", "C"]) c.get(n);
    await tick(); await tick(); await tick();
    expect(["A", "B", "C"].map((n) => c.get(n)?.status)).toEqual(["failed", "failed", "failed"]);
    expect(f.mock.calls.length).toBe(1);
    up = true; c.retry("A"); await tick();
    expect(c.get("A")?.status).toBe("ready");
    expect(c.failedCount()).toBe(2);
    c.retryAllFailed(); await tick(); await tick(); await tick();
    expect(c.failedCount()).toBe(0);
  });
  it("network errors are failures too (not 'ready')", async () => {
    const c = createArtClient({ fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch, gapMs: 1 });
    c.get("Goblin"); await tick();
    expect(c.get("Goblin")?.status).toBe("failed");
  });
});
