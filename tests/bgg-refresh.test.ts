import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BggBusyError, parseBggThing } from "@/lib/bgg";
import { applyChanges, BGG_FIELDS, diffFromBgg, lockAfterEdit, omitLocked, summarizeCounts, type RefreshCtx } from "@/lib/bgg-fields";
import { inWeeklySlice, weeklyBucket } from "@/lib/bgg-refresh";

let currentUid: number | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/server", () => ({ after: () => {} }));

const xml = (id: number, o: { name?: string; min?: number; max?: number; time?: number; weight?: number; year?: number; image?: string; type?: string; base?: number } = {}) =>
  `<item type="${o.type ?? "boardgame"}" id="${id}"><thumbnail>t</thumbnail><image>${o.image ?? "http://img/" + id}</image><name type="primary" value="${o.name ?? "Game " + id}"/><description>Desc ${id}</description><yearpublished value="${o.year ?? 2020}"/><minplayers value="${o.min ?? 1}"/><maxplayers value="${o.max ?? 4}"/><playingtime value="${o.time ?? 60}"/>${o.base ? `<link type="boardgameexpansion" id="${o.base}" value="Base" inbound="true"/>` : ""}<statistics><ratings><averageweight value="${o.weight ?? 2.5}"/></ratings></statistics></item>`;
const items = (...x: string[]) => `<items>${x.join("")}</items>`;
const ctx = (over: Partial<RefreshCtx> = {}): RefreshCtx => ({ gameId: 1, byBggId: new Map(), hasChildren: false, ...over });

describe("BGG field registry", () => {
  const game = { name: "Wingspan", yearPublished: 2019, minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 2.44, description: "d", imageUrl: "http://old", isExpansion: false, parentGameId: null };
  const bgg = parseBggThing(xml(1, { name: "Wingspan", year: 2019, min: 1, max: 5, time: 70, weight: 2.4412, image: "http://new" }))!;

  it("compares by value with decimals rounded and text trimmed, and lists only real differences", () => {
    const d = diffFromBgg(game, bgg, ctx());
    expect(d.changes.map((c) => c.field)).toEqual(["description", "imageUrl"]); // description "d" vs "Desc 1"
    expect(diffFromBgg({ ...game, description: "Desc 1 ", imageUrl: "http://new" }, bgg, ctx()).changes).toEqual([]);
    expect(diffFromBgg({ ...game, complexity: 2.44, description: "Desc 1", imageUrl: "http://new" }, bgg, ctx()).changes).toEqual([]);
  });

  it("apply turns changes into a column patch; a new base also flags the game as an expansion", () => {
    expect(applyChanges([{ field: "complexity", value: 3.1 }])).toEqual({ complexity: 3.1 });
    expect(applyChanges([{ field: "parentGameId", value: 7 }])).toEqual({ parentGameId: 7, isExpansion: true });
  });

  it("locked fields are skipped and reported, never changed", () => {
    const d = diffFromBgg(game, bgg, ctx(), ["imageUrl"]);
    expect(d.changes.map((c) => c.field)).toEqual(["description"]);
    expect(d.skippedLocked).toEqual([{ field: "imageUrl", label: "Image" }]);
    expect(omitLocked({ imageUrl: "x", complexity: 3 }, ["imageUrl"])).toEqual({ complexity: 3 });
  });

  it("never invents values: fields BGG does not have are left alone", () => {
    const sparse = parseBggThing(`<items><item type="boardgame" id="9"><name type="primary" value="X"/></item></items>`)!;
    const d = diffFromBgg({ ...game, name: "X" }, sparse, ctx());
    expect(d.changes).toEqual([]);
  });

  it("parentGameId comes from BGG's inbound expansion link, only when that base is in the library", () => {
    const exp = parseBggThing(xml(50, { type: "boardgameexpansion", base: 266192, name: "Wingspan: Oceania" }))!;
    const asExpansion = { ...game, name: "Wingspan: Oceania", isExpansion: false, description: "Desc 50", imageUrl: "http://img/50", complexity: 2.5, yearPublished: 2020, minPlayers: 1, maxPlayers: 4, playTimeMinutes: 60 };
    const none = diffFromBgg(asExpansion, exp, ctx({ gameId: 2 }));
    expect(none.changes.map((c) => c.field)).toEqual(["isExpansion"]); // base not in library: no parent link
    const withBase = diffFromBgg(asExpansion, exp, ctx({ gameId: 2, byBggId: new Map([[266192, { id: 1, isExpansion: false, parentGameId: null }]]) }));
    expect(withBase.changes.map((c) => c.field).sort()).toEqual(["isExpansion", "parentGameId"]);
    expect(withBase.changes.find((c) => c.field === "parentGameId")!.value).toBe(1);
    // a base that is itself an expansion is not a valid parent
    const bad = diffFromBgg(asExpansion, exp, ctx({ gameId: 2, byBggId: new Map([[266192, { id: 1, isExpansion: true, parentGameId: null }]]) }));
    expect(bad.changes.map((c) => c.field)).toEqual(["isExpansion"]);
  });

  it("the registry names exactly the BGG-sourced fields and nothing of the house's own data", () => {
    expect(BGG_FIELDS.map((f) => f.key)).toEqual(["name", "yearPublished", "minPlayers", "maxPlayers", "playTimeMinutes", "complexity", "description", "imageUrl", "isExpansion", "parentGameId"]);
    for (const own of ["notes", "location", "conditionNotes", "tags", "available", "kind"]) expect(BGG_FIELDS.some((f) => f.key === (own as never))).toBe(false);
  });

  it("editing a field by hand locks exactly the fields that changed (and only for BGG-linked games)", () => {
    const before = { ...game, bggId: 5, bggLockedFields: [] as string[] };
    expect(lockAfterEdit(before, { ...game, playTimeMinutes: 90 })).toEqual(["playTimeMinutes"]);
    expect(lockAfterEdit(before, { ...game, playTimeMinutes: 90, complexity: 3, description: "mine" }).sort()).toEqual(["complexity", "description", "playTimeMinutes"]);
    expect(lockAfterEdit(before, { ...game })).toEqual([]);
    expect(lockAfterEdit({ ...before, bggLockedFields: ["name"] }, { ...game, minPlayers: 2 }).sort()).toEqual(["minPlayers", "name"]);
    expect(lockAfterEdit({ ...before, bggId: null }, { ...game, playTimeMinutes: 90 })).toEqual([]);
  });

  it("summary reads like 'Updated 6 games: 4 new images, 2 complexity changes · 1 skipped (locked)'", () => {
    expect(summarizeCounts(6, { imageUrl: 4, complexity: 2 }, 1)).toBe("Updated 6 games: 4 new images, 2 complexity changes · 1 skipped (locked)");
    expect(summarizeCounts(1, { imageUrl: 1 }, 0)).toBe("Updated 1 game: 1 new image");
    expect(summarizeCounts(0, {}, 0)).toBe("No games needed updating");
  });
});

describe("weekly slicing", () => {
  it("visits every game within any 7 consecutive days, and each game once", () => {
    const ids = Array.from({ length: 53 }, (_, i) => i + 1);
    for (const start of [Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 29), Date.UTC(2027, 0, 3)]) {
      const seen = new Map<number, number>();
      for (let d = 0; d < 7; d++) for (const id of ids) if (inWeeklySlice(id, new Date(start + d * 86400000 + 3600_000))) seen.set(id, (seen.get(id) ?? 0) + 1);
      expect([...seen.keys()].sort((a, b) => a - b)).toEqual(ids);
      expect([...seen.values()].every((n) => n === 1)).toBe(true);
    }
    expect(weeklyBucket(new Date(Date.UTC(2026, 10, 1)))).not.toBe(weeklyBucket(new Date(Date.UTC(2026, 10, 2))));
  });
});

describe("refresh engine (real DB, mocked BGG)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const fd = (o: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.append(k, v);
    return f;
  };
  const calls: string[] = [];
  let respond: (url: string) => Response = () => new Response(items(), { status: 200 });
  const fetchFn = async (url: string) => {
    calls.push(url);
    return respond(url);
  };
  const sleep = async () => {};
  const byName = async (n: string) => (await db.select().from(schema.games)).find((g) => g.name === n)!;
  const redirectOf = async (p: Promise<unknown>) => (await p.then(() => "no redirect", (e: Error) => e.message));

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    process.env.BGG_API_TOKEN = "tok";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db.insert(schema.users).values([{ name: "Ada", email: "ada@example.com", role: "admin" }]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    currentUid = rows[0].id;
    const { ensureSettings } = await import("@/lib/data");
    await ensureSettings();
  });

  beforeEach(async () => {
    calls.length = 0;
    await db.delete(schema.bggRefreshRuns);
    await db.delete(schema.games);
    await db.update(schema.settings).set({ bggWeeklyRefresh: false });
  });

  const seed = async () => {
    await db.insert(schema.games).values([
      { name: "Wingspan", bggId: 1, bggSync: true, complexity: 2, playTimeMinutes: 70, minPlayers: 1, maxPlayers: 5, description: "old", imageUrl: "http://old/1", yearPublished: 2019 },
      { name: "Catan", bggId: 2, bggSync: true, complexity: 2, playTimeMinutes: 60, minPlayers: 3, maxPlayers: 4, description: "old", imageUrl: "http://old/2" },
      { name: "Paused", bggId: 3, bggSync: false, complexity: 1, playTimeMinutes: 10, description: "old", imageUrl: "http://old/3" },
      { name: "Home brew", complexity: 3, playTimeMinutes: 30, description: "mine" },
    ]);
  };
  const bggSays = () => {
    respond = () => new Response(items(xml(1, { name: "Wingspan", weight: 2.44, time: 70, min: 1, max: 5, year: 2019 }), xml(2, { name: "Catan", weight: 2.32, time: 75, min: 3, max: 4 }), xml(3, { weight: 4 })), { status: 200 });
  };

  it("saving the form with a changed BGG-sourced field locks it; an unchanged save locks nothing", async () => {
    await seed();
    const lib = await import("@/app/actions/library");
    const g = await byName("Wingspan");
    const form = (o: Record<string, string>) => fd({ id: String(g.id), name: "Wingspan", kind: "board", minPlayers: "1", maxPlayers: "5", playTimeMinutes: "70", complexity: "2", yearPublished: "2019", description: "old", imageUrl: "http://old/1", bggId: "1", bggSync: "on", ...o });
    expect(await redirectOf(lib.saveGame(null, form({})))).toContain("NEXT_REDIRECT:/library");
    expect((await byName("Wingspan")).bggLockedFields).toEqual([]);
    await redirectOf(lib.saveGame(null, form({ playTimeMinutes: "90" })));
    expect((await byName("Wingspan")).bggLockedFields).toEqual(["playTimeMinutes"]);
    await redirectOf(lib.saveGame(null, form({ playTimeMinutes: "90", location: "Shelf 2", notes: "x", complexity: "3.2" })));
    expect((await byName("Wingspan")).bggLockedFields.sort()).toEqual(["complexity", "playTimeMinutes"]); // location is not a BGG field
    // a game with no BGG id never locks anything
    const hb = await byName("Home brew");
    await redirectOf(lib.saveGame(null, fd({ id: String(hb.id), name: "Home brew", kind: "board", playTimeMinutes: "45", complexity: "3" })));
    expect((await byName("Home brew")).bggLockedFields).toEqual([]);
    expect((await byName("Home brew")).bggSync).toBe(false);
  });

  it("refresh updates unlocked fields, leaves locked ones, skips bggSync=false and games without a BGG id", async () => {
    await seed();
    await db.update(schema.games).set({ bggLockedFields: ["playTimeMinutes"] }).where(eq(schema.games.name, "Catan"));
    bggSays();
    const { startRun, executeRun } = await import("@/lib/bgg-refresh");
    const started = await startRun({ trigger: "manual" });
    if ("skipped" in started) throw new Error("expected a run");
    expect(started.ids).toHaveLength(2); // Wingspan + Catan only
    const run = await executeRun(started.run.id, started.ids, { token: "tok", fetchFn, sleep });
    expect(run.status).toBe("done");
    expect(run.processedGames).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/\/thing\?stats=1&id=1,2$/); // paused and unlinked games are not asked for
    const w = await byName("Wingspan");
    expect(w.complexity).toBe(2.44);
    expect(w.description).toBe("Desc 1");
    expect(w.imageUrl).toBe("http://img/1");
    expect(w.bggLastRefreshedAt).not.toBeNull();
    const c = await byName("Catan");
    expect(c.playTimeMinutes).toBe(60); // locked: kept
    expect(c.complexity).toBe(2.32);
    expect((await byName("Paused")).complexity).toBe(1);
    expect((await byName("Paused")).bggLastRefreshedAt).toBeNull();
    expect((await byName("Home brew")).description).toBe("mine");
    expect(run.updatedGames).toBe(2);
    expect(run.skippedLocked).toBe(1);
    const sum = run.changes as { games: { name: string; skippedLocked: unknown[] }[]; byField: Record<string, number> };
    expect(sum.byField.complexity).toBe(2);
    expect(sum.games.find((g) => g.name === "Catan")!.skippedLocked).toHaveLength(1);
    const { runText } = await import("@/lib/bgg-refresh");
    expect(runText(run)).toMatch(/^Updated 2 games: .*2 complexity changes.* · 1 skipped \(locked\)$/);
  });

  it("refresh bypasses the thing cache (always asks BGG fresh)", async () => {
    await seed();
    bggSays();
    const { startRun, executeRun } = await import("@/lib/bgg-refresh");
    for (let i = 0; i < 2; i++) {
      const s = await startRun({ trigger: "manual" });
      if ("skipped" in s) throw new Error("expected a run");
      await executeRun(s.run.id, s.ids, { token: "tok", fetchFn, sleep });
    }
    expect(calls).toHaveLength(2);
  });

  it("batches 20 ids per request with a pause between batches", async () => {
    await db.insert(schema.games).values(Array.from({ length: 45 }, (_, i) => ({ name: `G${i + 1}`, bggId: 1000 + i, bggSync: true })));
    respond = (url) => new Response(items(...(/id=([\d,]+)/.exec(url)![1].split(",").map((i) => xml(+i)))), { status: 200 });
    const sleeps: number[] = [];
    const { startRun, executeRun } = await import("@/lib/bgg-refresh");
    const s = await startRun({ trigger: "manual" });
    if ("skipped" in s) throw new Error("expected a run");
    const run = await executeRun(s.run.id, s.ids, { token: "tok", fetchFn, sleep: async (ms) => void sleeps.push(ms) });
    expect(calls.map((u) => /id=([\d,]+)/.exec(u)![1].split(",").length)).toEqual([20, 20, 5]);
    expect(sleeps.filter((x) => x === 1100)).toHaveLength(2);
    expect(run.processedGames).toBe(45);
  });

  it("BGG answering 202/429 twice stops the run with a clear status and reports the error; once is retried", async () => {
    await seed();
    const { startRun, executeRun } = await import("@/lib/bgg-refresh");
    let n = 0;
    respond = () => (n++ === 0 ? new Response("", { status: 202 }) : new Response(items(xml(1), xml(2)), { status: 200 }));
    let s = await startRun({ trigger: "manual" });
    if ("skipped" in s) throw new Error("expected a run");
    expect((await executeRun(s.run.id, s.ids, { token: "tok", fetchFn, sleep })).status).toBe("done"); // retried once
    respond = () => new Response("", { status: 429 });
    s = await startRun({ trigger: "manual" });
    if ("skipped" in s) throw new Error("expected a run");
    const stopped = await executeRun(s.run.id, s.ids, { token: "tok", fetchFn, sleep });
    expect(stopped.status).toBe("stopped");
    expect(stopped.error).toMatch(/busy/i);
    const { runText } = await import("@/lib/bgg-refresh");
    expect(runText(stopped)).toMatch(/^Stopped after 0 of 2 games/);
    const errs = await db.select().from(schema.appErrors);
    expect(errs.some((e) => e.source === "sync" && /BGG refresh stopped/.test(e.message))).toBe(true);
    expect(new BggBusyError().name).toBe("BggBusyError");
  });

  it("only one run at a time, and a stale 'running' run is swept so a new one can start", async () => {
    await seed();
    const { startRun } = await import("@/lib/bgg-refresh");
    const first = await startRun({ trigger: "manual" });
    expect("run" in first).toBe(true);
    expect(await startRun({ trigger: "manual" })).toEqual({ skipped: "running" });
    await db.update(schema.bggRefreshRuns).set({ startedAt: new Date(Date.now() - 3600_000) });
    const again = await startRun({ trigger: "manual" });
    expect("run" in again).toBe(true);
    expect((await db.select().from(schema.bggRefreshRuns)).map((r) => r.status).sort()).toEqual(["failed", "running"]);
  });

  it("Reset to BGG unlocks the field and applies BGG's current value at once", async () => {
    await seed();
    await db.update(schema.games).set({ playTimeMinutes: 99, bggLockedFields: ["playTimeMinutes", "complexity"] }).where(eq(schema.games.name, "Wingspan"));
    bggSays();
    const { resetFieldToBgg } = await import("@/lib/bgg-refresh");
    const g = await byName("Wingspan");
    const r = await resetFieldToBgg(g.id, "playTimeMinutes", { token: "tok", fetchFn, sleep });
    expect(r.ok).toBe(true);
    const after = await byName("Wingspan");
    expect(after.playTimeMinutes).toBe(70);
    expect(after.bggLockedFields).toEqual(["complexity"]);
    expect((await resetFieldToBgg(g.id, "notes", { token: "tok", fetchFn, sleep })).ok).toBe(false);
    expect((await resetFieldToBgg((await byName("Home brew")).id, "complexity", { token: "tok", fetchFn, sleep })).ok).toBe(false);
  });

  it("the resetToBgg form action is admin-only and redirects back to the edit page", async () => {
    await seed();
    const act = await import("@/app/actions/bgg-refresh");
    const g = await byName("Wingspan");
    delete process.env.BGG_API_TOKEN;
    expect(await redirectOf(act.resetToBgg("complexity", fd({ id: String(g.id) })))).toContain(`NEXT_REDIRECT:/library/${g.id}/edit?reset=error`);
    process.env.BGG_API_TOKEN = "tok";
  });

  it("weekly job: toggle off means no work and no BGG calls; on refreshes just today's slice and reports failures", async () => {
    await db.insert(schema.games).values(Array.from({ length: 21 }, (_, i) => ({ name: `W${i + 1}`, bggId: 500 + i, bggSync: true })));
    respond = (url) => new Response(items(...(/id=([\d,]+)/.exec(url)![1].split(",").map((i) => xml(+i)))), { status: 200 });
    const { dailyBggJob } = await import("@/lib/bgg-refresh");
    const now = new Date(Date.UTC(2026, 10, 3, 6, 0));
    expect(await dailyBggJob(now, { token: "tok", fetchFn, sleep })).toEqual({ skipped: "off" });
    expect(calls).toHaveLength(0);
    expect(await db.select().from(schema.bggRefreshRuns)).toHaveLength(0);

    await db.update(schema.settings).set({ bggWeeklyRefresh: true });
    const res = await dailyBggJob(now, { token: "tok", fetchFn, sleep });
    expect(res.refreshed).toBe(3); // 21 games, a seventh each day
    const [run] = await db.select().from(schema.bggRefreshRuns);
    expect(run.trigger).toBe("weekly");
    expect(run.totalGames).toBe(3);

    respond = () => new Response("", { status: 429 });
    const failed = await dailyBggJob(new Date(now.getTime() + 86400000), { token: "tok", fetchFn, sleep });
    expect(failed.ok).toBe(false);
    expect(await dailyBggJob(new Date(now.getTime() + 2 * 86400000), { token: "", fetchFn, sleep })).toMatchObject({ ok: false });
  });

  it("the daily cron runs the bgg job through runJob (isolated), doing nothing while the toggle is off", async () => {
    await seed();
    const cron = await import("@/lib/cron-daily");
    const res = await cron.runDaily(new Date(Date.UTC(2026, 10, 3, 6, 0)));
    const job = res.jobs.find((j) => j.name === "bgg");
    expect(job).toEqual({ name: "bgg", ok: true, error: undefined });
    expect(await db.select().from(schema.bggRefreshRuns)).toHaveLength(0);
  });
});
