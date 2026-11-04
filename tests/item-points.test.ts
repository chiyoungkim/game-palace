import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { choreTotal, donePoints, itemValue, tickPoints } from "@/lib/gpp";
import { cleanItemPoints, normalizeChecklist } from "@/lib/chore-checklist";
import { extractPoints, mergeChecklist, parseChoreText, planImport } from "@/lib/chore-import";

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

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
const S = { pointsMode: "per_item", defaultPoints: 10 };
const C = (over: Partial<{ points: number | null; pointsPerItem: number | null; checklist: { id: string; points?: number }[] }> = {}) => {
  const checklist = over.checklist ?? [];
  return { points: over.points ?? null, pointsPerItem: over.pointsPerItem ?? null, checklistLength: checklist.length, checklist };
};

describe("effective item value", () => {
  it("item.points, then chore.pointsPerItem, then the house default", () => {
    expect(itemValue(S, C({ pointsPerItem: 7 }), { points: 20 })).toBe(20);
    expect(itemValue(S, C({ pointsPerItem: 7 }), { points: 0 })).toBe(0); // 0 is a real value, not "unset"
    expect(itemValue(S, C({ pointsPerItem: 7 }), {})).toBe(7);
    expect(itemValue(S, C(), {})).toBe(10);
    expect(tickPoints(S, C({ pointsPerItem: 7 }), { points: 15 })).toBe(15);
    expect(tickPoints({ ...S, pointsMode: "per_chore" }, C(), { points: 15 })).toBe(0);
  });
  it("totals and the Done remainder use each item's own value", () => {
    const list = [{ id: "a", points: 20 }, { id: "b" }, { id: "c", points: 5 }];
    expect(choreTotal(S, C({ checklist: list }))).toBe(35);
    expect(choreTotal(S, C({ checklist: list, pointsPerItem: 8 }))).toBe(33);
    expect(donePoints(S, C({ checklist: list }), ["a"])).toBe(15);
    expect(donePoints(S, C({ checklist: list }), [])).toBe(35);
    expect(donePoints(S, C({ checklist: list }), ["a", "b", "c"])).toBe(0);
  });
  it("no checklist: chore.points, else per-item, else default; per_chore uses chore.points", () => {
    expect(choreTotal(S, C({ points: 40 }))).toBe(40);
    expect(donePoints(S, C({ points: 40 }), 0)).toBe(40);
    expect(donePoints(S, C({ pointsPerItem: 6 }), 0)).toBe(6);
    expect(donePoints(S, C(), 0)).toBe(10);
    expect(choreTotal({ ...S, pointsMode: "per_chore" }, C({ points: 25, checklist: [{ id: "a", points: 99 }] }))).toBe(25);
  });
  it("saved checklists keep only valid values (int 0-500)", () => {
    expect(cleanItemPoints("20")).toBe(20);
    expect(cleanItemPoints(0)).toBe(0);
    for (const bad of [-1, 501, 2.5, "", "x", null, undefined, NaN]) expect(cleanItemPoints(bad)).toBeNull();
    const out = normalizeChecklist([{ id: "a", text: "x", points: 20 }, { id: "b", text: "y", points: 9999 }, { id: "c", text: "z" }]);
    expect(out.map((i) => i.points)).toEqual([20, undefined, undefined]);
  });
});

describe("import: trailing values", () => {
  it("reads [20], (20 GPP) and | 20, but nothing else", () => {
    expect(extractPoints("Clean toilet bowl [20]")).toEqual({ text: "Clean toilet bowl", points: 20 });
    expect(extractPoints("Clean toilet bowl [20 GPP]")).toEqual({ text: "Clean toilet bowl", points: 20 });
    expect(extractPoints("Clean toilet bowl (20 GPP)")).toEqual({ text: "Clean toilet bowl", points: 20 });
    expect(extractPoints("Clean toilet bowl (20 pts)")).toEqual({ text: "Clean toilet bowl", points: 20 });
    expect(extractPoints("Clean toilet bowl | 20")).toEqual({ text: "Clean toilet bowl", points: 20 });
    expect(extractPoints("Clean toilet bowl | 20 gpp")).toEqual({ text: "Clean toilet bowl", points: 20 });
    expect(extractPoints("Clean toilet bowl [0]")).toEqual({ text: "Clean toilet bowl", points: 0 });
    expect(extractPoints("Clean toilet bowl [900]").points).toBe(500);
  });
  it("leaves brackets elsewhere in the text alone", () => {
    for (const t of ["Clean toilet (top and bottom)", "Wipe 3 shelves", "Dust (3)", "Mop [front] floor", "Clean (20 GPP) toilet bowl", "Scrub tub [and tiles]", "Vacuum (2 rooms)", "Sweep | porch"]) {
      expect(extractPoints(t)).toEqual({ text: t, points: null });
    }
  });
  it("flows through the parser into the plan (bullets, inline lists and single tasks)", () => {
    const text = "## Upstairs bathroom\nweekly:\n- Clean toilet bowl [20]\n- Wipe mirror (5 GPP)\n- Scrub tub | 15\n- Clean sink (top and bottom)\n\n## Garage\nmonthly: Sweep floor [30]";
    const parsed = parseChoreText(text);
    const plan = planImport(parsed, [{ id: 1, name: "Upstairs bathroom", kind: "space" }, { id: 2, name: "Garage", kind: "space" }], []);
    const bath = plan.chores.find((c) => c.space.name === "Upstairs bathroom")!;
    expect(bath.checklist.map((i) => [i.text, i.points ?? null])).toEqual([["Clean toilet bowl", 20], ["Wipe mirror", 5], ["Scrub tub", 15], ["Clean sink (top and bottom)", null]]);
    const garage = plan.chores.find((c) => c.space.name === "Garage")!;
    expect(garage.checklist).toEqual([]);
    expect(garage.title).toBe("Garage — Sweep floor");
    expect(garage.points).toBe(30);
  });
  it("CSV tasks carry values too", () => {
    const parsed = parseChoreText("space,task,frequency\nKitchen,\"Wipe counters [10], Mop floor | 25\",weekly");
    expect(parsed.rows[0].tasks).toEqual(["Wipe counters", "Mop floor"]);
    expect(parsed.rows[0].points).toEqual({ "wipe counters": 10, "mop floor": 25 });
  });
  it("merge only fills a value when the existing item has none", () => {
    const existing = [{ id: "a", text: "Clean toilet bowl" }, { id: "b", text: "Wipe mirror", points: 12 }];
    const out = mergeChecklist(existing, [{ text: "clean toilet bowl", points: 20 }, { text: "Wipe mirror", points: 99 }, { text: "Scrub tub", points: 15 }], (i) => ({ id: "n", text: i.text, ...(i.points != null ? { points: i.points } : {}) }));
    expect(out).toEqual([{ id: "a", text: "Clean toilet bowl", points: 20 }, { id: "b", text: "Wipe mirror", points: 12 }, { id: "n", text: "Scrub tub", points: 15 }]);
  });
});

describe("custom item values against the database", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const bal = async (u: number) => (await import("@/lib/gpp-data")).balanceFor(u);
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
    const rows = await db.insert(schema.users).values([{ name: "Ada Admin", email: "ada@example.com", role: "admin", gppEnabled: true }]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok" });
  });
  const tick = (a: typeof import("@/app/actions/chores"), id: number, item: string, day = "2026-12-01") => a.toggleChoreItem(fd({ id: String(id), occurrence: day, itemId: item }));

  it("ticks pay each item's value at tick time; unticking reverses exactly that; later changes never rewrite history", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const [chore] = await db.insert(schema.chores).values({ title: "Bath", scheduleType: "one_off", dueDate: "2026-12-01", pointsPerItem: 8, checklist: [{ id: "x", text: "toilet", points: 20 }, { id: "y", text: "mirror" }, { id: "z", text: "tub", points: 0 }] } as never).returning();
    await tick(a, chore.id, "x");
    expect(await bal(ids.Ada)).toBe(20);
    await tick(a, chore.id, "y"); // inherits the chore's 8
    expect(await bal(ids.Ada)).toBe(28);
    await tick(a, chore.id, "z"); // a real zero
    expect(await bal(ids.Ada)).toBe(28);
    // the admin raises the toilet to 50 and lowers mirror to 1 afterwards
    await db.update(schema.chores).set({ checklist: [{ id: "x", text: "toilet", points: 50 }, { id: "y", text: "mirror", points: 1 }, { id: "z", text: "tub", points: 0 }] as never }).where((await import("drizzle-orm")).eq(schema.chores.id, chore.id));
    const before = await db.select().from(schema.gppLedger);
    expect(before.filter((l) => l.kind === "earn").map((l) => l.delta).sort((p, q) => p - q)).toEqual([8, 20]);
    expect(await bal(ids.Ada)).toBe(28); // history untouched
    // unticking reverses what that tick actually paid (20 and 8), not the new values
    await tick(a, chore.id, "x");
    expect(await bal(ids.Ada)).toBe(8);
    await tick(a, chore.id, "y");
    expect(await bal(ids.Ada)).toBe(0);
    // ticking again pays the NEW values
    await tick(a, chore.id, "x");
    expect(await bal(ids.Ada)).toBe(50);
    // append-only: the original earn rows are still there with their original amounts
    const after = await db.select().from(schema.gppLedger);
    expect(after.filter((l) => l.kind === "earn").map((l) => l.delta).sort((p, q) => p - q)).toEqual([8, 20, 50]);
  });

  it("Done pays the items still open at their values; marking everything done after a custom tick adds up", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const [chore] = await db.insert(schema.chores).values({ title: "Kitchen", scheduleType: "one_off", dueDate: "2026-12-02", checklist: [{ id: "a", text: "sink", points: 30 }, { id: "b", text: "stove", points: 25 }, { id: "c", text: "floor" }] } as never).returning();
    const start = await bal(ids.Ada);
    await tick(a, chore.id, "a", "2026-12-02");
    expect(await bal(ids.Ada)).toBe(start + 30);
    await a.completeChore(fd({ id: String(chore.id), forDate: "2026-12-02", markAll: "on" }));
    expect(await bal(ids.Ada)).toBe(start + 30 + 25 + 10);
    const comp = (await db.select().from(schema.choreCompletions)).find((c) => c.choreId === chore.id)!;
    expect(comp.pointsAwarded).toBe(35);
  });

  it("a chore with no checklist pays chore.points", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const [chore] = await db.insert(schema.chores).values({ title: "Mow", scheduleType: "one_off", dueDate: "2026-12-03", points: 45, checklist: [] } as never).returning();
    const start = await bal(ids.Ada);
    await a.completeChore(fd({ id: String(chore.id), forDate: "2026-12-03" }));
    expect(await bal(ids.Ada)).toBe(start + 45);
  });

  it("saving a chore keeps item values and rejects out-of-range ones", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const f = fd({ title: "Saved", category: "cleaning", scheduleType: "fixed", recurrence: "weekly", weekdays: "6", checklist: JSON.stringify([{ id: "p", text: "one", points: 20 }, { id: "q", text: "two", points: 501 }, { id: "r", text: "three" }]) });
    await a.saveChore(null as never, f);
    const saved = (await db.select().from(schema.chores)).find((c) => c.title === "Saved")!;
    expect(saved.checklist.map((i) => i.points)).toEqual([20, undefined, undefined]);
  });
});
