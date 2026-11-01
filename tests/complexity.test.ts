import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseBggThing, round2 } from "@/lib/bgg";
import { fmtComplexity } from "@/lib/format";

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
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

describe("decimal complexity (pure)", () => {
  it("BGG averageweight is kept to two decimals and clamped to 1-5", () => {
    const thing = (w: string) => parseBggThing(`<item type="boardgame" id="1"><name type="primary" value="X"/><statistics><ratings><averageweight value="${w}"/></ratings></statistics></item>`)?.complexity;
    expect(thing("2.4468")).toBe(2.45);
    expect(thing("3.9")).toBe(3.9);
    expect(thing("0")).toBeUndefined(); // 0 = not rated
    expect(thing("0.4")).toBe(1);
    expect(thing("5.3")).toBe(5);
    expect(round2(1.005 + 1)).toBeCloseTo(2.01, 2);
  });
  it("shows one decimal", () => {
    expect(fmtComplexity(2.44)).toBe("2.4");
    expect(fmtComplexity(3)).toBe("3.0");
    expect(fmtComplexity(2.45)).toBe("2.5");
  });
});

describe("Fill details from BGG never overwrites (real DB, mocked BGG)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const fd = (o: Record<string, string> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
  const complexityOf = async (name: string) => (await db.select().from(schema.games)).find((g) => g.name === name)!.complexity;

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
    const rows = await db.insert(schema.users).values([{ name: "Ada", email: "ada@example.com", role: "admin" }, { name: "Vic", email: "vic@example.com", role: "visitor" }]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    const { ensureSettings } = await import("@/lib/data");
    await ensureSettings();
    await db.insert(schema.games).values([
      { name: "Wingspan", bggId: 266192, complexity: 2, minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, description: "d", imageUrl: "http://i" },
      { name: "Home brew", complexity: 3, minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, description: "d", imageUrl: "http://i" },
    ]);
    vi.stubGlobal("fetch", async (url: string) => new Response(String(url).includes("/thing") ? `<items><item type="boardgame" id="266192"><name type="primary" value="Wingspan"/><statistics><ratings><averageweight value="2.4412"/></ratings></statistics></item></items>` : "<items/>", { status: 200 }));
  });

  it("decimals survive the database (stored as numeric(3,2), read as numbers)", async () => {
    await db.update(schema.games).set({ complexity: 2.45 }).where((await import("drizzle-orm")).eq(schema.games.name, "Home brew"));
    expect(await complexityOf("Home brew")).toBe(2.45);
    await db.update(schema.games).set({ complexity: 3 }).where((await import("drizzle-orm")).eq(schema.games.name, "Home brew"));
    expect(await complexityOf("Home brew")).toBe(3);
  });

  it("Fill details only fills gaps: an existing complexity is never overwritten", async () => {
    const imp = await import("@/app/actions/import");
    currentUid = 2;
    await expect(imp.fillFromBgg()).rejects.toThrow("Forbidden");
    currentUid = 1;
    await imp.fillFromBgg();
    expect(await complexityOf("Wingspan")).toBe(2);
    expect(await complexityOf("Home brew")).toBe(3);
    await db.update(schema.games).set({ complexity: null }).where((await import("drizzle-orm")).eq(schema.games.name, "Wingspan"));
    await imp.fillFromBgg();
    expect(await complexityOf("Wingspan")).toBe(2.44); // gap filled, rounded to 2 decimals
    currentUid = null;
  });

  it("the library form accepts decimals and rejects out-of-range values", async () => {
    const lib = await import("@/app/actions/library");
    currentUid = 1;
    const base = { name: "Decimal game", kind: "board" };
    const res = await lib.saveGame(null, fd({ ...base, complexity: "2.4" })).catch((e) => e);
    void res;
    expect(await complexityOf("Decimal game")).toBe(2.4);
    const bad = await lib.saveGame(null, fd({ name: "Too heavy", kind: "board", complexity: "5.5" }));
    expect(bad?.error).toMatch(/1 to 5/);
    currentUid = null;
  });
});
