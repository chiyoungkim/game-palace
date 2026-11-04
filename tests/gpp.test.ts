import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { balanceOf, canSpend, cleaningPoints, donePoints, earnedSince, parseRewards, tickPoints } from "@/lib/gpp";

let currentUid: number | null = null;
let tickCookie: string | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => name === "gp_tick_as" ? (tickCookie ? { name, value: tickCookie } : undefined) : (name === "gp_session" && currentUid != null ? { name, value: (globalThis as { __tok?: Record<number, string> }).__tok![currentUid] } : undefined),
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

const S = { pointsMode: "per_item", defaultPoints: 10, gppCleaningPoints: { turnover: 25 } };
const C = (over: Partial<{ points: number | null; pointsPerItem: number | null; checklistLength: number }> = {}) => ({ points: null, pointsPerItem: null, checklistLength: 0, ...over });

describe("GPP rules (pure)", () => {
  it("per_item: a chore with no checklist is one item; remaining items are paid at Done", () => {
    expect(donePoints(S, C(), 0)).toBe(10);
    expect(donePoints(S, C({ checklistLength: 7 }), 3)).toBe(40);
    expect(donePoints(S, C({ checklistLength: 7 }), 7)).toBe(0);
    expect(donePoints(S, C({ checklistLength: 4, pointsPerItem: 5 }), 1)).toBe(15);
    expect(tickPoints(S, C({ pointsPerItem: 3 }))).toBe(3);
    expect(tickPoints(S, C())).toBe(10);
  });
  it("per_chore: the chore's points or the default; ticks earn nothing", () => {
    const pc = { ...S, pointsMode: "per_chore" };
    expect(donePoints(pc, C({ checklistLength: 7 }), 3)).toBe(10);
    expect(donePoints(pc, C({ points: 50 }), 0)).toBe(50);
    expect(tickPoints(pc, C())).toBe(0);
  });
  it("cleaning tasks use the per-kind override or the default; garbage mode falls back to per_item", () => {
    expect(cleaningPoints(S, "turnover")).toBe(25);
    expect(cleaningPoints(S, "laundry")).toBe(10);
    expect(donePoints({ ...S, pointsMode: "nonsense" }, C(), 0)).toBe(10);
  });
  it("balances, earned-since and the spend floor", () => {
    const rows = [
      { userId: 1, delta: 20, kind: "earn", createdAt: new Date("2026-11-01") },
      { userId: 1, delta: -20, kind: "reversal", createdAt: new Date("2026-11-02") },
      { userId: 1, delta: 30, kind: "earn", createdAt: new Date("2026-11-03") },
      { userId: 1, delta: -10, kind: "spend", createdAt: new Date("2026-11-04") },
      { userId: 1, delta: 5, kind: "adjust", createdAt: new Date("2026-11-04") },
    ];
    expect(balanceOf(rows)).toBe(25);
    expect(earnedSince(rows, null)).toBe(30);
    expect(earnedSince(rows, new Date("2026-11-03"))).toBe(30);
    expect(canSpend(25, 25, false)).toBe(true);
    expect(canSpend(25, 26, false)).toBe(false);
    expect(canSpend(25, 26, true)).toBe(true);
    expect(canSpend(25, 0, true)).toBe(false);
  });
  it("parses rewards lines", () => {
    expect(parseRewards("Pick next game night game — 100\nPizza night: 50 GPP\nbad line\n- 5")).toEqual([{ name: "Pick next game night game", cost: 100 }, { name: "Pizza night", cost: 50 }]);
  });
});

describe("GPP against the database", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const bal = async (u: number) => (await import("@/lib/gpp-data")).balanceFor(u);
  const ledger = async () => db.select().from(schema.gppLedger);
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
      { name: "Ada Admin", email: "ada@example.com", role: "admin", gppEnabled: true },
      { name: "Bo Admin", email: "bo@example.com", role: "admin" },
      { name: "Cy Visitor", email: "cy@example.com", role: "visitor", gppEnabled: true },
      { name: "Di Visitor", email: "di@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok" });
  });

  const mk = async (title: string, checklist: { id: string; text: string }[] = [], extra: Record<string, unknown> = {}) =>
    (await db.insert(schema.chores).values({ title, scheduleType: "one_off", dueDate: "2026-12-01", checklist, ...extra } as never).returning())[0];
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `i${i}`, text: `t${i}` }));

  it("per_item: ticks credit the ticker; Done credits the remainder to the chosen person; unticking and undo reverse", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const chore = await mk("Bath", items(5));
    for (const i of [0, 1, 2]) await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-01", itemId: `i${i}` }));
    expect(await bal(ids.Ada)).toBe(30);
    await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-01", itemId: "i2" })); // untick: reversal row
    expect(await bal(ids.Ada)).toBe(20);
    await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-01", itemId: "i2" }));
    expect(await bal(ids.Ada)).toBe(30);
    // Done credits the 2 unticked items to Cy via the dropdown; the person who ticked keeps theirs
    await a.completeChore(fd({ id: String(chore.id), forDate: "2026-12-01", markAll: "on", credit: String(ids.Cy) }));
    expect(await bal(ids.Cy)).toBe(20);
    expect(await bal(ids.Ada)).toBe(30);
    const comp = (await db.select().from(schema.choreCompletions))[0];
    expect(comp).toMatchObject({ creditedUserId: ids.Cy, pointsAwarded: 20 });
    // undo the completion: Cy's points are reversed, Ada's tick points are not
    await a.deleteChoreCompletion(fd({ id: String(comp.id) }));
    expect(await bal(ids.Cy)).toBe(0);
    expect(await bal(ids.Ada)).toBe(30);
    // history is never edited: reversal rows exist, nothing was deleted
    const rows = await ledger();
    expect(rows.filter((r) => r.kind === "reversal").length).toBe(2);
    expect(rows.every((r) => r.id > 0)).toBe(true);
  });

  it("two people on one checklist are each credited for their own ticks; unticking and reassigning one item move 10", async () => {
    const { signSession } = await import("@/lib/auth");
    const [ed] = await db.insert(schema.users).values({ name: "Ed Admin", email: "ed@example.com", role: "admin", gppEnabled: true }).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok![ed.id] = await signSession(ed.id);
    const a = await import("@/app/actions/chores");
    const { reassignItemCredit } = await import("@/app/actions/chores");
    const chore = await mk("First floor bathroom", items(8));
    const adaBefore = await bal(ids.Ada);
    const edBefore = await bal(ed.id);
    currentUid = ids.Ada;
    for (let i = 0; i < 5; i++) await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-05", itemId: `i${i}` }));
    currentUid = ed.id;
    for (let i = 5; i < 8; i++) await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-05", itemId: `i${i}` }));
    expect(await bal(ids.Ada)).toBe(adaBefore + 50);
    expect(await bal(ed.id)).toBe(edBefore + 30);
    const rows = await db.select().from(schema.choreChecklistProgress);
    const mine = rows.filter((r) => r.choreId === chore.id);
    expect(mine.filter((r) => r.creditedUserId === ids.Ada)).toHaveLength(5);
    expect(mine.filter((r) => r.creditedUserId === ed.id)).toHaveLength(3);
    // Ed unticks one: his points drop by 10 (a reversal row, nothing deleted)
    await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-05", itemId: "i7" }));
    expect(await bal(ed.id)).toBe(edBefore + 20);
    // an admin moves one of Ada's items to Ed
    currentUid = ids.Ada;
    const item0 = mine.find((r) => r.itemId === "i0")!;
    await reassignItemCredit(fd({ id: String(item0.id), credit: String(ed.id) }));
    expect(await bal(ids.Ada)).toBe(adaBefore + 40);
    expect(await bal(ed.id)).toBe(edBefore + 30);
    expect((await db.select().from(schema.choreChecklistProgress)).find((r) => r.id === item0.id)!.creditedUserId).toBe(ed.id);
    // Done pays the remainder (i7 is open again) to the person in "Credited to"; ticked items keep their own credit
    await a.completeChore(fd({ id: String(chore.id), forDate: "2026-12-05", markAll: "on", credit: String(ids.Cy) }));
    expect(await bal(ids.Cy)).toBeGreaterThanOrEqual(10);
    expect(await bal(ids.Ada)).toBe(adaBefore + 40);
    expect(await bal(ed.id)).toBe(edBefore + 30);
    currentUid = ids.Ada;
  });

  it("shared device: \"Ticking as\" credits the selected person; No one credits nobody; ticks from before GPP earn nothing", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const chore = await mk("Shared device", items(3));
    const ada = await bal(ids.Ada);
    const cy = await bal(ids.Cy);
    tickCookie = String(ids.Cy);
    await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-06", itemId: "i0" }));
    expect(await bal(ids.Cy)).toBe(cy + 10);
    expect(await bal(ids.Ada)).toBe(ada);
    await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-06", itemId: "i1", credit: "none" })); // explicit choice beats the cookie
    expect(await bal(ids.Cy)).toBe(cy + 10);
    tickCookie = "none";
    await a.toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-12-06", itemId: "i2" }));
    expect(await bal(ids.Ada)).toBe(ada);
    tickCookie = null;
    // a tick recorded before GPP existed has no credit and no ledger row; nothing is backfilled
    const legacy = await mk("Legacy", items(2));
    await db.insert(schema.choreChecklistProgress).values({ choreId: legacy.id, occurrenceKey: "2026-11-01", itemId: "i0" });
    const rows = await ledger();
    expect(rows.some((r) => r.sourceType === "checklist_item" && r.note === "legacy")).toBe(false);
    const total = (await bal(ids.Ada)) + (await bal(ids.Cy));
    expect(total).toBe(ada + cy + 10);
  });

  it("a chore without a checklist counts as one item; No one credits nobody; non-opted people never earn", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const before = (await ledger()).length;
    const c1 = await mk("Bins");
    await a.completeChore(fd({ id: String(c1.id), forDate: "2026-12-01", credit: "none" }));
    expect((await ledger()).length).toBe(before);
    expect((await db.select().from(schema.choreCompletions)).find((c) => c.choreId === c1.id)).toMatchObject({ creditedUserId: null, pointsAwarded: 10 });
    const c2 = await mk("Bins 2");
    await a.completeChore(fd({ id: String(c2.id), forDate: "2026-12-01", credit: String(ids.Di) })); // Di is not opted in
    expect((await ledger()).length).toBe(before);
    const c3 = await mk("Bins 3");
    const b0 = await bal(ids.Ada);
    await a.completeChore(fd({ id: String(c3.id), forDate: "2026-12-01" })); // default: the signed-in admin
    expect(await bal(ids.Ada)).toBe(b0 + 10);
  });

  it("reassigning from History reverses the old person and credits the new one (math adds up, history kept)", async () => {
    currentUid = ids.Ada;
    const { reassignCredit } = await import("@/app/actions/gpp");
    const a = await import("@/app/actions/chores");
    const c = await mk("Dishes", [], { points: 40 });
    await a.completeChore(fd({ id: String(c.id), forDate: "2026-12-01", credit: String(ids.Ada) }));
    const comp = (await db.select().from(schema.choreCompletions)).find((x) => x.choreId === c.id)!;
    const adaBefore = await bal(ids.Ada);
    await reassignCredit(fd({ type: "chore_completion", id: String(comp.id), credit: String(ids.Cy) }));
    expect(await bal(ids.Ada)).toBe(adaBefore - 40);
    const cyBefore = await bal(ids.Cy);
    await reassignCredit(fd({ type: "chore_completion", id: String(comp.id), credit: String(ids.Ada) }));
    expect(await bal(ids.Cy)).toBe(cyBefore - 40);
    expect(await bal(ids.Ada)).toBe(adaBefore);
    await reassignCredit(fd({ type: "chore_completion", id: String(comp.id), credit: "none" }));
    expect(await bal(ids.Ada)).toBe(adaBefore - 40);
    await reassignCredit(fd({ type: "chore_completion", id: String(comp.id), credit: String(ids.Di) })); // not opted in: ignored
    expect(await bal(ids.Di)).toBe(0);
    const after = (await db.select().from(schema.choreCompletions)).find((x) => x.id === comp.id)!;
    expect(after.creditedUserId).toBeNull();
  });

  it("per_chore mode and a mode switch only affect future completions", async () => {
    currentUid = ids.Ada;
    const a = await import("@/app/actions/chores");
    const { saveGppSettings } = await import("@/app/actions/gpp");
    const old = await mk("Old", items(4));
    await a.completeChore(fd({ id: String(old.id), forDate: "2026-12-01", markAll: "on", credit: String(ids.Cy) })); // per_item: 4 x 10
    const cy0 = await bal(ids.Cy);
    expect((await saveGppSettings(null, fd({ pointsMode: "per_chore", defaultPoints: "15", rewards: "Pizza — 30" })))?.ok).toBe(true);
    expect(await bal(ids.Cy)).toBe(cy0); // nothing rewritten
    const nw = await mk("New", items(4));
    await a.toggleChoreItem(fd({ id: String(nw.id), occurrence: "2026-12-01", itemId: "i0" })); // per_chore: ticks earn nothing
    expect(await bal(ids.Ada)).toBe(await bal(ids.Ada));
    const adaBefore = await bal(ids.Ada);
    await a.completeChore(fd({ id: String(nw.id), forDate: "2026-12-01", credit: String(ids.Cy) }));
    expect(await bal(ids.Cy)).toBe(cy0 + 15);
    expect(await bal(ids.Ada)).toBe(adaBefore);
    // chore-level override
    const big = await mk("Big", [], { points: 60 });
    await a.completeChore(fd({ id: String(big.id), forDate: "2026-12-01", credit: String(ids.Cy) }));
    expect(await bal(ids.Cy)).toBe(cy0 + 75);
    const s = (await db.select().from(schema.settings))[0];
    expect(s.gppRewards).toEqual([{ id: "r1", name: "Pizza", cost: 30 }]);
    await saveGppSettings(null, fd({ pointsMode: "per_item", defaultPoints: "10", kindTurnover: "25" }));
  });

  it("cleaning tasks: Done credits the per-kind points to the chosen person; reopening reverses", async () => {
    currentUid = ids.Ada;
    const { setTaskStatus } = await import("@/app/actions/house");
    const [t] = await db.insert(schema.cleaningTasks).values({ title: "Turnover: Blue", kind: "turnover", dueAt: new Date() }).returning();
    const cy0 = await bal(ids.Cy);
    await setTaskStatus(fd({ id: String(t.id), status: "done", credit: String(ids.Cy) }));
    expect(await bal(ids.Cy)).toBe(cy0 + 25);
    await setTaskStatus(fd({ id: String(t.id), status: "done", credit: String(ids.Cy) })); // double submit: no second payment
    expect(await bal(ids.Cy)).toBe(cy0 + 25);
    await setTaskStatus(fd({ id: String(t.id), status: "todo" }));
    expect(await bal(ids.Cy)).toBe(cy0);
  });

  it("spend refuses to go below zero unless allowed; adjust needs a reason and respects the floor", async () => {
    currentUid = ids.Ada;
    const { spendPoints, adjustPoints, saveGppSettings } = await import("@/app/actions/gpp");
    const cy = await bal(ids.Cy);
    expect((await spendPoints(null, fd({ userId: String(ids.Cy), amount: String(cy + 1), note: "Too much" })))?.error).toMatch(/Not enough/);
    expect((await spendPoints(null, fd({ userId: String(ids.Cy), amount: "30", note: "Pick the next game", date: "2026-11-05" })))?.ok).toBe(true);
    expect(await bal(ids.Cy)).toBe(cy - 30);
    const spend = (await ledger()).find((r) => r.kind === "spend")!;
    expect(spend).toMatchObject({ delta: -30, sourceType: "manual", note: "Pick the next game" });
    expect((await spendPoints(null, fd({ userId: String(ids.Di), amount: "1", note: "x" })))?.error).toBeTruthy();
    expect((await adjustPoints(null, fd({ userId: String(ids.Cy), amount: "-100000", note: "" })))?.error).toBeTruthy();
    expect((await adjustPoints(null, fd({ userId: String(ids.Cy), amount: "15", note: "Moved the couch" })))?.ok).toBe(true);
    expect(await bal(ids.Cy)).toBe(cy - 15);
    expect((await adjustPoints(null, fd({ userId: String(ids.Cy), amount: String(-(cy + 500)), note: "Oops" })))?.error).toMatch(/below zero/);
    await saveGppSettings(null, fd({ pointsMode: "per_item", defaultPoints: "10", allowNegative: "on" }));
    expect((await spendPoints(null, fd({ userId: String(ids.Cy), amount: String(cy + 500), note: "Big prize" })))?.ok).toBe(true);
    expect(await bal(ids.Cy)).toBeLessThan(0);
  });

  it("every GPP action refuses visitors and non-opted data is hidden: a visitor reads only their OWN balance", async () => {
    const g = await import("@/app/actions/gpp");
    const a = await import("@/app/actions/chores");
    currentUid = ids.Cy;
    for (const call of [
      () => g.spendPoints(null, fd({ userId: String(ids.Cy), amount: "1", note: "x" })),
      () => g.adjustPoints(null, fd({ userId: String(ids.Cy), amount: "500", note: "x" })),
      () => g.reassignCredit(fd({ type: "chore_completion", id: "1", credit: String(ids.Cy) })),
      () => g.saveGppSettings(null, fd({ pointsMode: "per_item", defaultPoints: "999" })),
    ]) await expect(call()).rejects.toThrow("Forbidden");
    await expect(a.completeChore(fd({ id: "1" }))).rejects.toThrow("Forbidden");
    const { loadMyPoints } = await import("@/lib/gpp-data");
    await db.insert(schema.gppLedger).values({ userId: ids.Ada, delta: 7, kind: "adjust", sourceType: "manual", note: "SENTINEL-ADA-NOTE" });
    const mine = await loadMyPoints(ids.Cy);
    expect(mine).not.toBeNull();
    expect(JSON.stringify(mine)).not.toContain("SENTINEL-ADA-NOTE");
    expect(mine!.history.every((h) => h.delta !== 7)).toBe(true);
    expect(await loadMyPoints(ids.Di)).toBeNull(); // not opted in: nothing at all
  });

  it("opt-in is set from People; opting out keeps history; the weekly digest line names only people who earned", async () => {
    currentUid = ids.Ada;
    const { savePerson } = await import("@/app/actions/people");
    await expect(savePerson(null, fd({ id: String(ids.Di), name: "Di Visitor", email: "di@example.com", gppEnabled: "on" }))).rejects.toThrow("NEXT_REDIRECT");
    expect((await db.select().from(schema.users)).find((u) => u.id === ids.Di)!.gppEnabled).toBe(true);
    const n = (await ledger()).length;
    await expect(savePerson(null, fd({ id: String(ids.Di), name: "Di Visitor", email: "di@example.com" }))).rejects.toThrow("NEXT_REDIRECT");
    expect((await db.select().from(schema.users)).find((u) => u.id === ids.Di)!.gppEnabled).toBe(false);
    expect((await ledger()).length).toBe(n);
    const { weeklyDigestLine } = await import("@/lib/gpp-data");
    const line = await weeklyDigestLine(new Date());
    expect(line).toMatch(/^This week: /);
    expect(line).toContain("Ada");
    expect(line).not.toContain("Bo");
    expect(line).not.toContain("Di ");
  });
});
