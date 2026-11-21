import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar: Record<string, string> = {};
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar[n] != null ? { name: n, value: jar[n] } : undefined), set: (n: string, v: string) => { jar[n] = v; }, delete: (n: string) => { delete jar[n]; } }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));

const SENTINEL = "SENTINEL-ALEX-SECRET-7731";
function ctx(applet: string): { params: Promise<{ applet: string }> };
function ctx(applet: string, key: string): { params: Promise<{ applet: string; key: string }> };
function ctx(applet: string, key?: string) { return { params: Promise.resolve(key === undefined ? { applet } : { applet, key }) }; }
const put = (value: unknown, expectedVersion?: number) => new Request("http://x/api", { method: "PUT", body: JSON.stringify({ value, expectedVersion }) });

describe("applets platform", () => {
  const ids: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const signIn = (who: string | null) => { if (who) jar.gp_session = tokens[who]; else delete jar.gp_session; delete jar.gp_preview; };
  let keyRoute: typeof import("@/app/api/applets/[applet]/data/[key]/route");
  let listRoute: typeof import("@/app/api/applets/[applet]/data/route");
  let exportRoute: typeof import("@/app/api/applets/[applet]/export/route");
  let data: typeof import("@/lib/applets/data");
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Alex Visitor", email: "alex@example.com", role: "visitor" },
      { name: "Bo Visitor", email: "bo@example.com", role: "visitor" },
    ]).returning();
    for (const r of rows) { ids[r.name.split(" ")[0]] = r.id; tokens[r.name.split(" ")[0]] = await signSession(r.id); }
    keyRoute = await import("@/app/api/applets/[applet]/data/[key]/route");
    listRoute = await import("@/app/api/applets/[applet]/data/route");
    exportRoute = await import("@/app/api/applets/[applet]/export/route");
    data = await import("@/lib/applets/data");
  });
  beforeEach(() => { data.resetWriteLimits(); });

  const putKey = (key: string, value: unknown, v?: number) => keyRoute.PUT(put(value, v), ctx("token-tracker", key));
  const getKey = (key: string) => keyRoute.GET(new Request("http://x"), ctx("token-tracker", key));

  it("signed-out requests are refused", async () => {
    signIn(null);
    expect((await getKey("board")).status).toBe(401);
    expect((await putKey("board", {})).status).toBe(401);
    expect((await listRoute.GET(new Request("http://x"), ctx("token-tracker"))).status).toBe(401);
    expect((await exportRoute.GET(new Request("http://x"), ctx("token-tracker"))).status).toBe(401);
  });

  it("a missing key reads as 200 with value null and version 0 (no browser error on first visit)", async () => {
    signIn("Alex");
    const r = await getKey("never-saved");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ value: null, version: 0 });
  });

  it("round trip: put, get, list, overwrite bumps the version", async () => {
    signIn("Alex");
    const r1 = await putKey("board", { note: SENTINEL }, 0);
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ version: 1 });
    const g = await (await getKey("board")).json();
    expect(g).toMatchObject({ value: { note: SENTINEL }, version: 1 });
    const r2 = await putKey("board", { note: "two" }, 1);
    expect(await r2.json()).toMatchObject({ version: 2 });
    const list = await (await listRoute.GET(new Request("http://x"), ctx("token-tracker"))).json();
    expect(list.keys.map((k: { key: string }) => k.key)).toEqual(["board"]);
    // a plain overwrite (no expectedVersion) works too
    expect(await (await putKey("board", { note: "three" })).json()).toMatchObject({ version: 3 });
  });

  it("USER ISOLATION: another person never sees the sentinel in get, list, export or by guessing keys", async () => {
    signIn("Alex"); await putKey("secret", { s: SENTINEL });
    signIn("Bo");
    expect(await (await getKey("secret")).json()).toMatchObject({ value: null, version: 0 });
    const list = JSON.stringify(await (await listRoute.GET(new Request("http://x"), ctx("token-tracker"))).json());
    expect(list).not.toContain("secret");
    const exp = await (await exportRoute.GET(new Request("http://x"), ctx("token-tracker"))).text();
    expect(exp).not.toContain(SENTINEL);
    // Bo writing the same key creates Bo's own row, Alex's is untouched
    await putKey("secret", { s: "bo" }, 0);
    signIn("Alex");
    expect(await (await getKey("secret")).json()).toMatchObject({ value: { s: SENTINEL } });
    // Bo deleting does not touch Alex
    signIn("Bo"); await keyRoute.DELETE(new Request("http://x"), ctx("token-tracker", "secret"));
    signIn("Alex"); expect((await (await getKey("secret")).json()).value).toEqual({ s: SENTINEL });
  });

  it("ADMINS CAN'T READ OTHERS' VALUES: no route returns another person's data; the admin aggregate has counts only", async () => {
    signIn("Alex"); await putKey("adm", { s: SENTINEL });
    signIn("Ada");
    const bodies = [
      await (await getKey("adm")).text(),
      await (await listRoute.GET(new Request("http://x"), ctx("token-tracker"))).text(),
      await (await exportRoute.GET(new Request("http://x"), ctx("token-tracker"))).text(),
    ];
    for (const b of bodies) expect(b).not.toContain(SENTINEL);
    const agg = await data.aggregateCounts();
    expect(JSON.stringify(agg)).not.toContain(SENTINEL);
    expect(Object.keys(agg[0]).sort()).toEqual(["appletId", "bytes", "items", "people"]);
    expect(agg[0].people).toBeGreaterThanOrEqual(1);
  });

  it("PREVIEW-AS is refused for every route (neither the admin's nor the previewed person's data is served)", async () => {
    const { signPreview } = await import("@/lib/auth");
    signIn("Alex"); await putKey("pv", { s: SENTINEL });
    signIn("Ada");
    jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    for (const res of [
      await getKey("pv"), await putKey("pv", { x: 1 }), await keyRoute.DELETE(new Request("http://x"), ctx("token-tracker", "pv")),
      await listRoute.GET(new Request("http://x"), ctx("token-tracker")), await listRoute.DELETE(new Request("http://x"), ctx("token-tracker")), await exportRoute.GET(new Request("http://x"), ctx("token-tracker")),
    ]) {
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain(SENTINEL);
    }
    delete jar.gp_preview;
    signIn("Alex"); expect((await getKey("pv")).status).toBe(200); // untouched
  });

  it("unknown tools are 404; admin-only tools are 404 for visitors", async () => {
    const { APPLETS } = await import("@/lib/applets/registry");
    APPLETS.push({ id: "admin-only-test", name: "x", icon: "x", description: "", route: "/tools/x", visibility: "admins" });
    try {
      signIn("Alex");
      expect((await keyRoute.GET(new Request("http://x"), ctx("nope", "k"))).status).toBe(404);
      expect((await keyRoute.GET(new Request("http://x"), ctx("admin-only-test", "k"))).status).toBe(404);
      signIn("Ada");
      expect((await keyRoute.GET(new Request("http://x"), ctx("admin-only-test", "k"))).status).toBe(200);
    } finally { APPLETS.pop(); }
  });

  it("LIMITS: 256 KB per value, objects only, valid keys, friendly messages", async () => {
    signIn("Alex");
    const big = await putKey("big", { blob: "x".repeat(257 * 1024) });
    expect(big.status).toBe(413);
    expect((await big.json()).message).toMatch(/too big/i);
    expect((await putKey("ok", { blob: "x".repeat(200 * 1024) })).status).toBe(200);
    for (const bad of [[1, 2], "str", 5, null]) expect((await putKey("o2", bad)).status).toBe(400);
    expect((await putKey("bad key!", {})).status).toBe(400);
    expect((await putKey("a".repeat(65), {})).status).toBe(400);
    expect((await putKey("neg", {}, -1)).status).toBe(400);
  });

  it("LIMITS: 2 MB per person per tool, and other tools/people are not affected", async () => {
    signIn("Bo");
    await data.deleteAll(ids.Bo, "token-tracker");
    for (let i = 0; i < 8; i++) expect((await putKey(`q${i}`, { b: "x".repeat(250 * 1024) })).status).toBe(200); // ~1.95 MB
    const over = await putKey("q8", { b: "x".repeat(150 * 1024) });
    expect(over.status).toBe(413);
    expect((await over.json()).message).toMatch(/not enough room/i);
    // replacing an existing key counts only the difference
    expect((await putKey("q0", { b: "x".repeat(10 * 1024) })).status).toBe(200);
    expect((await putKey("q8", { b: "x".repeat(150 * 1024) })).status).toBe(200);
    await data.deleteAll(ids.Bo, "token-tracker");
  });

  it("LIMITS: 100 keys per tool", async () => {
    signIn("Bo"); await data.deleteAll(ids.Bo, "token-tracker");
    for (let i = 0; i < 100; i++) await data.putValue(ids.Bo, "token-tracker", `k${i}`, { i }, undefined, 1_000_000 + i * 2000);
    const r = await putKey("k100", { i: 1 });
    expect(r.status).toBe(413);
    expect((await r.json()).error).toBe("too_many_keys");
    expect((await putKey("k5", { i: 2 })).status).toBe(200); // existing keys can still be updated
    await data.deleteAll(ids.Bo, "token-tracker");
  });

  it("LIMITS: 60 writes per minute per person (then 429 + Retry-After), recovering after the minute; reads are free; other people unaffected", async () => {
    const t0 = 5_000_000;
    for (let i = 0; i < 60; i++) await data.putValue(ids.Alex, "token-tracker", "rate", { i }, undefined, t0 + i * 100);
    await expect(data.putValue(ids.Alex, "token-tracker", "rate", { i: 61 }, undefined, t0 + 6000)).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    await expect(data.putValue(ids.Bo, "token-tracker", "rate", { i: 1 }, undefined, t0 + 6000)).resolves.toBeTruthy();
    await expect(data.putValue(ids.Alex, "token-tracker", "rate", { i: 62 }, undefined, t0 + 61_000)).resolves.toBeTruthy();
    signIn("Alex"); data.resetWriteLimits();
    for (let i = 0; i < 60; i++) await putKey("rate2", { i });
    const limited = await putKey("rate2", { i: 99 });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
    expect((await limited.json()).message).toMatch(/slow down/i);
    expect((await getKey("rate2")).status).toBe(200);
  });

  it("VERSION CONFLICT: a stale expectedVersion is a 409 with the current version and does not overwrite", async () => {
    signIn("Alex");
    await putKey("cv", { v: "A" }, 0);
    await putKey("cv", { v: "B" }, 1); // device 2 saves
    const stale = await putKey("cv", { v: "stale" }, 1); // device 1 still has version 1
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "conflict", currentVersion: 2 });
    expect((await (await getKey("cv")).json()).value).toEqual({ v: "B" });
    const dupCreate = await putKey("cv", { v: "again" }, 0); // "should not exist yet" but does
    expect(dupCreate.status).toBe(409);
    // resolving with the current version works
    expect((await putKey("cv", { v: "mine" }, 2)).status).toBe(200);
  });

  it("export returns only my items as a JSON attachment; delete one key; delete all", async () => {
    signIn("Alex");
    await putKey("e1", { a: 1 }); await putKey("e2", { b: 2 });
    const exp = await exportRoute.GET(new Request("http://x"), ctx("token-tracker"));
    expect(exp.headers.get("Content-Disposition")).toMatch(/attachment; filename="token-tracker-my-data\.json"/);
    const body = await exp.json();
    expect(body.applet).toBe("token-tracker");
    expect(body.items.e1.value).toEqual({ a: 1 });
    expect(JSON.stringify(body)).not.toContain("SENTINEL-BO");
    expect(await (await keyRoute.DELETE(new Request("http://x"), ctx("token-tracker", "e1"))).json()).toEqual({ deleted: true });
    expect(await (await keyRoute.DELETE(new Request("http://x"), ctx("token-tracker", "e1"))).json()).toEqual({ deleted: false });
    const all = await (await listRoute.DELETE(new Request("http://x"), ctx("token-tracker"))).json();
    expect(all.deleted).toBeGreaterThanOrEqual(1);
    expect((await (await listRoute.GET(new Request("http://x"), ctx("token-tracker"))).json()).keys).toEqual([]);
    // Bo's data survives Alex's delete-all
    signIn("Bo"); await putKey("mine", { z: 1 }, 0);
    signIn("Alex"); await listRoute.DELETE(new Request("http://x"), ctx("token-tracker"));
    signIn("Bo"); expect((await (await getKey("mine")).json()).value).toEqual({ z: 1 });
  });

  it("profile action deleteMyAppletData deletes only the caller's rows, and is refused during a preview", async () => {
    const { signPreview } = await import("@/lib/auth");
    const { deleteMyAppletData } = await import("@/app/actions/portal");
    const f = new FormData(); f.set("appletId", "token-tracker");
    signIn("Bo"); await putKey("pa", { a: 1 }); signIn("Alex"); await putKey("pa", { a: 2 });
    signIn("Ada"); jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    await expect(deleteMyAppletData(f)).rejects.toThrow();
    delete jar.gp_preview; signIn("Alex");
    expect((await getKey("pa")).status).toBe(200);
    await deleteMyAppletData(f);
    expect((await (await getKey("pa")).json()).value).toBeNull();
    signIn("Bo"); expect((await (await getKey("pa")).json()).value).toEqual({ a: 1 });
  });

  it("applet data is cascade-deleted with the person and excluded from backups", async () => {
    const { EXCLUDED_TABLES } = await import("@/lib/backup-core");
    expect(EXCLUDED_TABLES.has("applet_data")).toBe(true);
    const [tmp] = await db.insert(schema.users).values({ name: "Temp", email: "tmp@example.com", role: "visitor" }).returning();
    await data.putValue(tmp.id, "token-tracker", "board", { a: 1 });
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.users).where(eq(schema.users.id, tmp.id));
    expect(await data.listKeys(tmp.id, "token-tracker")).toEqual([]);
  });
});
