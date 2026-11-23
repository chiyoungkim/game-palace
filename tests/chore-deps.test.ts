import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { computeNotes, findCycle, orderByDeps, parseDepTarget, pendingOf, type Dep, type DepChoreInfo } from "@/lib/chore-deps";
import { extractAfter, parseChoreText, planImport } from "@/lib/chore-import";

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

const info = (over: Partial<DepChoreInfo> & { id: number }): DepChoreInfo => ({ title: `Chore ${over.id}`, roomName: null, state: "today", dueDay: "2026-11-23", checklist: [], doneIds: [], ...over });
const map = (...l: DepChoreInfo[]) => new Map(l.map((c) => [c.id, c]));
const dep = (o: Partial<Dep> & { choreId: number; dependsOnChoreId: number }): Dep => ({ itemId: null, dependsOnItemId: null, ...o });

describe("pending rules", () => {
  const d = dep({ choreId: 2, dependsOnChoreId: 1 });
  it.each([
    ["today", true],
    ["overdue", true],
    ["upcoming", false],
    ["snoozed", false],
    ["done", false],
    ["inactive", false],
  ] as const)("earlier chore %s -> pending %s", (state, want) => {
    expect(!!pendingOf(d, map(info({ id: 1, state })))).toBe(want);
  });
  it("says due today vs overdue", () => {
    expect(pendingOf(d, map(info({ id: 1, state: "today", title: "Clip claws" })))).toMatchObject({ title: "Clip claws", when: "due today", href: "#chore-1" });
    expect(pendingOf(d, map(info({ id: 1, state: "overdue" })))?.when).toBe("overdue");
  });
  it("an item dependency clears when that item is ticked in the current occurrence", () => {
    const di = dep({ choreId: 2, dependsOnChoreId: 1, dependsOnItemId: "a" });
    const cl = [{ id: "a", text: "Left paws" }];
    expect(pendingOf(di, map(info({ id: 1, checklist: cl })))?.title).toBe("Left paws");
    expect(pendingOf(di, map(info({ id: 1, checklist: cl, doneIds: ["a"] })))).toBeNull();
    expect(pendingOf(di, map(info({ id: 1, checklist: [] })))).toBeNull(); // item was deleted
  });
  it("a missing earlier chore is not pending", () => {
    expect(pendingOf(d, map())).toBeNull();
  });
  it("a fortnightly earlier task is not pending in the off week, but is when due (weekly later task)", () => {
    expect(pendingOf(d, map(info({ id: 1, state: "upcoming", dueDay: "2026-11-30" })))).toBeNull();
    expect(pendingOf(d, map(info({ id: 1, state: "today" })))).not.toBeNull();
  });
});

describe("notes and ordering", () => {
  it("puts the note on the later item and 'Do before' on the earlier row", () => {
    const deps = [dep({ choreId: 2, itemId: "v1", dependsOnChoreId: 1 })];
    const n = computeNotes(deps, map(info({ id: 1, title: "Clip claws" }), info({ id: 2, title: "Vacuum", roomName: "Den", checklist: [{ id: "v1", text: "Vacuum the rug" }] })));
    expect(n.get(2)!.itemAfter.v1[0]).toMatchObject({ title: "Clip claws", when: "due today" });
    expect(n.get(1)!.before[0].label).toBe("Vacuum the rug (Den)");
  });
  it("produces nothing once the earlier task is done", () => {
    const n = computeNotes([dep({ choreId: 2, dependsOnChoreId: 1 })], map(info({ id: 1, state: "upcoming" }), info({ id: 2 })));
    expect(n.size).toBe(0);
  });
  it("sorts the earlier first when both are due the same day, only within a day", () => {
    const items = [
      { kind: "chore", id: 2, dueDay: "2026-11-23" }, { kind: "chore", id: 1, dueDay: "2026-11-23" }, { kind: "chore", id: 3, dueDay: "2026-11-24" },
    ];
    expect(orderByDeps(items, [dep({ choreId: 2, dependsOnChoreId: 1 })]).map((i) => i.id)).toEqual([1, 2, 3]);
    expect(orderByDeps(items, []).map((i) => i.id)).toEqual([2, 1, 3]);
  });
  it("keeps the original order when a loop slips in", () => {
    const items = [{ kind: "chore", id: 1, dueDay: "d" }, { kind: "chore", id: 2, dueDay: "d" }];
    expect(orderByDeps(items, [dep({ choreId: 1, dependsOnChoreId: 2 }), dep({ choreId: 2, dependsOnChoreId: 1 })]).map((i) => i.id)).toEqual([1, 2]);
  });
});

describe("cycle detection", () => {
  const items = (c: number) => (c === 1 ? ["a", "b"] : c === 2 ? ["x"] : []);
  it("accepts a chain", () => {
    expect(findCycle([dep({ choreId: 2, dependsOnChoreId: 1 }), dep({ choreId: 3, dependsOnChoreId: 2 })], items)).toBeNull();
  });
  it("refuses A->B->A", () => {
    expect(findCycle([dep({ choreId: 2, dependsOnChoreId: 1 }), dep({ choreId: 1, dependsOnChoreId: 2 })], items)).not.toBeNull();
  });
  it("refuses a three-chore loop", () => {
    expect(findCycle([dep({ choreId: 2, dependsOnChoreId: 1 }), dep({ choreId: 3, dependsOnChoreId: 2 }), dep({ choreId: 1, dependsOnChoreId: 3 })], items)).not.toBeNull();
  });
  it("refuses item-level loops", () => {
    expect(findCycle([dep({ choreId: 2, itemId: "x", dependsOnChoreId: 1, dependsOnItemId: "a" }), dep({ choreId: 1, itemId: "a", dependsOnChoreId: 2, dependsOnItemId: "x" })], items)).not.toBeNull();
  });
  it("allows items of the same chores in a consistent order", () => {
    expect(findCycle([dep({ choreId: 2, itemId: "x", dependsOnChoreId: 1, dependsOnItemId: "a" }), dep({ choreId: 1, itemId: "b", dependsOnChoreId: 2, dependsOnItemId: "x" })], items)).toBeNull();
  });
  it("refuses a chore-level link combined with a reverse item-level link", () => {
    expect(findCycle([dep({ choreId: 2, dependsOnChoreId: 1 }), dep({ choreId: 1, itemId: "a", dependsOnChoreId: 2, dependsOnItemId: "x" })], items)).not.toBeNull();
  });
});

describe("targets and import syntax", () => {
  it("parses picker values", () => {
    expect(parseDepTarget("12")).toEqual({ dependsOnChoreId: 12, dependsOnItemId: null });
    expect(parseDepTarget("12:ab_c")).toEqual({ dependsOnChoreId: 12, dependsOnItemId: "ab_c" });
    expect(parseDepTarget("x")).toBeNull();
  });
  it("extracts a trailing (after: …) and leaves other parentheses alone", () => {
    expect(extractAfter("Vacuum rug (after: Clip claws)")).toEqual({ text: "Vacuum rug", after: "Clip claws" });
    expect(extractAfter("Vacuum rug (top and bottom)")).toEqual({ text: "Vacuum rug (top and bottom)", after: null });
    expect(extractAfter("Vacuum rug (after: Clip claws) [20]")).toEqual({ text: "Vacuum rug [20]", after: "Clip claws" });
    expect(extractAfter("Vacuum (AFTER : clip claws)").after).toBe("clip claws");
  });
  it("resolves case-insensitively within the import and against existing chores, and warns on the rest", () => {
    const text = "## Pets\nevery 2 weeks: Clip claws\n## Den\nweekly: Vacuum rug (after: clip CLAWS), Dust shelves (after: Water plants), Mop (after: nothing like this)";
    const plan = planImport(parseChoreText(text), [{ id: 1, name: "Den", kind: "space" }, { id: 2, name: "Pets", kind: "space" }], [{ id: 9, title: "Water plants", roomId: null, checklist: [{ id: "w1", text: "Fern" }] }]);
    const den = plan.chores.find((c) => c.space.name === "Den")!;
    const rug = den.checklist.find((i) => i.text === "Vacuum rug")!;
    expect(rug.after?.ref).toMatchObject({ type: "proposed" });
    expect(den.checklist.find((i) => i.text === "Dust shelves")!.after?.ref).toEqual({ type: "existing", choreId: 9 });
    const mop = den.checklist.find((i) => i.text === "Mop")!;
    expect(mop.after).toEqual({ text: "nothing like this", ref: null }); // kept, not dropped
    expect(plan.warnings.some((w) => /nothing like this/.test(w.reason) && w.text === "Mop")).toBe(true);
    expect(plan.warnings.filter((w) => /matches no chore/.test(w.reason))).toHaveLength(1);
  });
  it("matches a checklist item text and a single-task chore's after", () => {
    const plan = planImport(parseChoreText("## Den\nweekly: Polish desk (after: Wipe window)\n## Study\nweekly: Wipe window"), [], []);
    expect(plan.chores.find((c) => c.title.includes("Polish"))!.after?.ref).toMatchObject({ type: "proposed" });
  });
});

describe("with a database", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let adminId = 0;
  const fd = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x); return f; };
  const base = { scheduleType: "fixed", recurrence: "daily" };
  const make = async (title: string, over: Record<string, unknown> = {}) => (await db.insert(schema.chores).values({ title, scheduleType: "fixed", recurrence: "daily", createdAt: new Date("2026-01-01T00:00:00Z"), ...over } as never).returning())[0];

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
    const [u] = await db.insert(schema.users).values({ name: "Ada Admin", email: "ada@example.com", role: "admin" }).returning();
    adminId = u.id;
    (globalThis as { __tok?: Record<number, string> }).__tok = { [u.id]: await signSession(u.id) };
    currentUid = u.id;
  });

  it("loadChores carries the notes, completing the earlier chore clears them, snooze and skip mean no note", async () => {
    const { loadChores } = await import("@/lib/chores-data");
    const a = await import("@/app/actions/chores");
    const claws = await make("Clip claws");
    const vac = await make("Vacuum", { checklist: [{ id: "v1", text: "Vacuum rug" }] });
    await db.insert(schema.choreDependencies).values({ choreId: vac.id, itemId: "v1", dependsOnChoreId: claws.id });
    let data = await loadChores();
    const rowOf = (id: number) => data.items.find((i) => i.kind === "chore" && i.id === id)!;
    expect(rowOf(vac.id).dep.itemAfter.v1[0]).toMatchObject({ title: "Clip claws", when: expect.stringMatching(/due today|overdue/) });
    expect(rowOf(claws.id).dep.before[0].label).toContain("Vacuum rug");
    const order = data.items.filter((i) => i.id === claws.id || i.id === vac.id).map((i) => i.id);
    expect(order).toEqual([claws.id, vac.id]);

    // snoozed: no note
    await db.update(schema.chores).set({ snoozedUntil: new Date(Date.now() + 86400_000 * 2) }).where((await import("drizzle-orm")).eq(schema.chores.id, claws.id));
    data = await loadChores();
    expect(rowOf(vac.id).dep.itemAfter.v1).toBeUndefined();
    await db.update(schema.chores).set({ snoozedUntil: null }).where((await import("drizzle-orm")).eq(schema.chores.id, claws.id));

    // skipped: the occurrence moves on, so no note
    await a.skipChore(fd({ id: String(claws.id) }));
    data = await loadChores();
    expect(rowOf(vac.id).dep.itemAfter.v1).toBeUndefined();

    // a daily chore completed after being skipped: completing also clears (done in this occurrence)
    const c2 = await make("Brush dog");
    const v2 = await make("Wash bed");
    await db.insert(schema.choreDependencies).values({ choreId: v2.id, itemId: null, dependsOnChoreId: c2.id });
    data = await loadChores();
    expect(rowOf(v2.id).dep.after).toHaveLength(1);
    const { today } = data;
    await a.completeChore(fd({ id: String(c2.id), forDate: today }));
    data = await loadChores();
    expect(rowOf(v2.id).dep.after).toHaveLength(0);
  });

  it("an item dependency clears when the earlier item is ticked", async () => {
    const { loadChores } = await import("@/lib/chores-data");
    const a = await import("@/app/actions/chores");
    const e = await make("Pre-clean", { checklist: [{ id: "p1", text: "Pick up toys" }, { id: "p2", text: "Clear table" }] });
    const l = await make("Mop floor");
    await db.insert(schema.choreDependencies).values({ choreId: l.id, itemId: null, dependsOnChoreId: e.id, dependsOnItemId: "p1" });
    let data = await loadChores();
    expect(data.items.find((i) => i.id === l.id && i.kind === "chore")!.dep.after[0].title).toBe("Pick up toys");
    await a.toggleChoreItem(fd({ id: String(e.id), occurrence: data.today, itemId: "p1" }));
    data = await loadChores();
    expect(data.items.find((i) => i.id === l.id && i.kind === "chore")!.dep.after).toHaveLength(0);
  });

  it("saveChore saves picks and refuses loops and self-links", async () => {
    const a = await import("@/app/actions/chores");
    const { eq } = await import("drizzle-orm");
    const x = await make("Loop X");
    const y = await make("Loop Y");
    const form = (c: { id: number; title: string }, deps: unknown) => fd({ ...base, id: String(c.id), title: c.title, deps: JSON.stringify(deps), checklist: "[]" });
    expect((await a.saveChore(null, form(y, [{ itemId: null, target: String(x.id) }])))?.ok).toBe(true);
    expect((await db.select().from(schema.choreDependencies).where(eq(schema.choreDependencies.choreId, y.id))).length).toBe(1);
    const loop = await a.saveChore(null, form(x, [{ itemId: null, target: String(y.id) }]));
    expect(loop?.error).toMatch(/loop/i);
    expect((await db.select().from(schema.choreDependencies).where(eq(schema.choreDependencies.choreId, x.id))).length).toBe(0);
    expect((await a.saveChore(null, form(x, [{ itemId: null, target: String(x.id) }])))?.error).toMatch(/itself/);
    // removing the pick clears it; leaving the field out leaves things alone
    expect((await a.saveChore(null, fd({ ...base, id: String(y.id), title: y.title, checklist: "[]" })))?.ok).toBe(true);
    expect((await db.select().from(schema.choreDependencies).where(eq(schema.choreDependencies.choreId, y.id))).length).toBe(1);
    expect((await a.saveChore(null, form(y, [])))?.ok).toBe(true);
    expect((await db.select().from(schema.choreDependencies).where(eq(schema.choreDependencies.choreId, y.id))).length).toBe(0);
  });

  it("import links (after: …) and reports nothing dropped", async () => {
    const a = await import("@/app/actions/chores");
    const { eq } = await import("drizzle-orm");
    const text = "## Pets\nweekly: Trim fur\n## Den\nweekly: Hoover rug (after: trim fur), Wipe sill (after: Ghost task)";
    const r = await a.commitChoreImport(text, { opts: {} });
    expect(r?.ok).toBe(true);
    const chores = await db.select().from(schema.chores);
    const den = chores.find((c) => c.title.includes("Den"))!;
    const fur = chores.find((c) => c.title.endsWith("Trim fur"))!;
    const deps = await db.select().from(schema.choreDependencies).where(eq(schema.choreDependencies.choreId, den.id));
    expect(deps).toHaveLength(1);
    expect(deps[0]).toMatchObject({ dependsOnChoreId: fur.id, dependsOnItemId: null, itemId: den.checklist.find((i) => i.text === "Hoover rug")!.id });
    expect(den.checklist.map((i) => i.text)).toContain("Wipe sill"); // the unresolved task is still imported
    void adminId;
  });
});
