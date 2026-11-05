import path from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";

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

describe("auto-complete when every checklist item is ticked", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  let today = "";
  const bal = async (n: string) => (await import("@/lib/gpp-data")).balanceFor(ids[n]);
  const setSettings = (v: Partial<typeof schema.settings.$inferInsert>) => db.update(schema.settings).set(v);
  const comps = (choreId: number) => db.select().from(schema.choreCompletions).where(eq(schema.choreCompletions.choreId, choreId));
  const mk = async (over: Record<string, unknown>) => (await db.insert(schema.chores).values({ scheduleType: "one_off", dueDate: today, ...over } as never).returning())[0];
  const tick = async (choreId: number, item: string, as: string | null = null, day = today) => {
    const a = await import("@/app/actions/chores");
    await a.toggleChoreItem(fd({ id: String(choreId), occurrence: day, itemId: item, ...(as ? { credit: String(ids[as]) } : {}) }));
  };
  const two = [{ id: "a", text: "sink" }, { id: "b", text: "stove" }];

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
      { name: "Bo Admin", email: "bo@example.com", role: "admin", gppEnabled: true },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok", pointsMode: "per_item", defaultPoints: 10 });
    const { dayKey } = await import("@/lib/time");
    today = dayKey(new Date(), (await db.select().from(schema.settings))[0].timezone);
    currentUid = ids.Ada;
  });

  it("the last tick records the completion: doneAt = last tick, credited = last ticker, per_item pays nothing extra", async () => {
    const c = await mk({ title: "Kitchen", checklist: two });
    await tick(c.id, "a", "Ada");
    expect(await comps(c.id)).toHaveLength(0);
    await tick(c.id, "b", "Bo");
    const [comp] = await comps(c.id);
    expect(comp).toMatchObject({ autoCompleted: true, forDate: today, creditedUserId: ids.Bo, pointsAwarded: 0, skipped: false });
    const last = (await db.select().from(schema.choreChecklistProgress).where(eq(schema.choreChecklistProgress.itemId, "b"))).find((p) => p.choreId === c.id)!;
    expect(comp.doneAt.getTime()).toBe(last.doneAt.getTime());
    expect(await bal("Ada")).toBe(10); // item a only
    expect(await bal("Bo")).toBe(10); // item b only: no remainder, no double count
    const { nextDue } = await import("@/lib/chores");
    expect(nextDue((await db.select().from(schema.chores).where(eq(schema.chores.id, c.id)))[0], await comps(c.id), new Date(), "UTC").state).toBe("done");
  });

  it("unticking an item reopens it and reverses the item; ticking again completes again", async () => {
    const c = await mk({ title: "Bath", checklist: two });
    const a0 = await bal("Ada");
    await tick(c.id, "a");
    await tick(c.id, "b");
    expect(await comps(c.id)).toHaveLength(1);
    expect(await bal("Ada")).toBe(a0 + 20);
    await tick(c.id, "b"); // untick
    expect(await comps(c.id)).toHaveLength(0);
    expect(await bal("Ada")).toBe(a0 + 10);
    await tick(c.id, "b");
    expect(await comps(c.id)).toHaveLength(1);
    expect(await bal("Ada")).toBe(a0 + 20);
  });

  it("per_chore: the chore's points go to the last ticker; unticking takes them back", async () => {
    await setSettings({ pointsMode: "per_chore" });
    const c = await mk({ title: "Garage", checklist: two, points: 40 });
    const [a0, b0] = [await bal("Ada"), await bal("Bo")];
    await tick(c.id, "a", "Ada");
    await tick(c.id, "b", "Bo");
    expect([await bal("Ada"), await bal("Bo")]).toEqual([a0, b0 + 40]);
    expect((await comps(c.id))[0]).toMatchObject({ creditedUserId: ids.Bo, pointsAwarded: 40 });
    await tick(c.id, "a", "Ada"); // untick
    expect(await comps(c.id)).toHaveLength(0);
    expect([await bal("Ada"), await bal("Bo")]).toEqual([a0, b0]);
    const ledger = (await db.select().from(schema.gppLedger)).filter((l) => l.sourceType === "chore_completion");
    expect(ledger.map((l) => l.kind).sort()).toEqual(["earn", "reversal"]); // append-only
    await setSettings({ pointsMode: "per_item" });
  });

  it("catch-up completes a fully ticked occurrence with its last tick's time and ticker; idempotent; never double-completes", async () => {
    const c = await mk({ title: "Old", checklist: two });
    const t1 = new Date(Date.now() - 3 * 86400_000), t2 = new Date(Date.now() - 2 * 86400_000);
    await db.insert(schema.choreChecklistProgress).values([
      { choreId: c.id, occurrenceKey: today, itemId: "a", doneAt: t1, doneById: ids.Ada, creditedUserId: ids.Ada },
      { choreId: c.id, occurrenceKey: today, itemId: "b", doneAt: t2, doneById: ids.Bo, creditedUserId: null },
    ]);
    const { loadChores } = await import("@/lib/chores-data");
    await loadChores();
    await loadChores();
    const { autoCompleteCaughtUp } = await import("@/lib/chore-auto");
    expect(await autoCompleteCaughtUp()).toBe(0);
    const all = await comps(c.id);
    expect(all).toHaveLength(1);
    expect(all[0].doneAt.getTime()).toBe(t2.getTime());
    expect(all[0].creditedUserId).toBe(ids.Bo); // last ticker (no explicit credit recorded)
    // nobody recorded: no one is credited
    const c2 = await mk({ title: "Nobody", checklist: [{ id: "a", text: "x" }] });
    await db.insert(schema.choreChecklistProgress).values({ choreId: c2.id, occurrenceKey: today, itemId: "a", doneAt: t1 });
    await loadChores();
    expect((await comps(c2.id))[0]).toMatchObject({ creditedUserId: null, autoCompleted: true });
    // a partly ticked chore and a chore without a checklist are left alone
    const c3 = await mk({ title: "Partial", checklist: two });
    await db.insert(schema.choreChecklistProgress).values({ choreId: c3.id, occurrenceKey: today, itemId: "a" });
    const c4 = await mk({ title: "Plain", checklist: [] });
    await loadChores();
    expect(await comps(c3.id)).toHaveLength(0);
    expect(await comps(c4.id)).toHaveLength(0);
  });

  it("after_completion schedules from the last tick's time", async () => {
    const c = await mk({ title: "Descale", scheduleType: "after_completion", intervalCount: 7, intervalUnit: "days", dueDate: null, checklist: [{ id: "a", text: "x" }] });
    const t = new Date(Date.now() - 3 * 86400_000);
    await db.insert(schema.choreChecklistProgress).values({ choreId: c.id, occurrenceKey: today, itemId: "a", doneAt: t, doneById: ids.Ada });
    const { loadChores } = await import("@/lib/chores-data");
    const data = await loadChores();
    const st = data.states.find((s) => s.chore.id === c.id)!;
    const { dayKey, shiftDayKey } = await import("@/lib/time");
    expect(st.due.dueDay).toBe(shiftDayKey(dayKey(t, data.tz), 7));
  });

  it("toggle off keeps the old behaviour (nothing auto-completes, not even catch-up)", async () => {
    await setSettings({ autoCompleteChores: false });
    const c = await mk({ title: "Manual", checklist: two });
    await tick(c.id, "a");
    await tick(c.id, "b");
    const { loadChores } = await import("@/lib/chores-data");
    await loadChores();
    expect(await comps(c.id)).toHaveLength(0);
    // Done still works as before and is not marked automatic
    const a = await import("@/app/actions/chores");
    await a.completeChore(fd({ id: String(c.id), forDate: today }));
    expect((await comps(c.id))[0].autoCompleted).toBe(false);
    await setSettings({ autoCompleteChores: true });
  });

  it("removing an automatic entry from History unticks the finishing item so it does not complete again", async () => {
    const c = await mk({ title: "Remove me", checklist: two });
    await tick(c.id, "a");
    await tick(c.id, "b");
    const [comp] = await comps(c.id);
    const a = await import("@/app/actions/chores");
    await a.deleteChoreCompletion(fd({ id: String(comp.id) }));
    const { loadChores } = await import("@/lib/chores-data");
    await loadChores();
    expect(await comps(c.id)).toHaveLength(0);
    expect((await db.select().from(schema.choreChecklistProgress)).filter((p) => p.choreId === c.id).map((p) => p.itemId)).toEqual(["a"]);
  });

  it("guest cleaning tasks with a checklist behave the same: done on the last tick, reopened on untick", async () => {
    const h = await import("@/app/actions/house");
    const [t] = await db.insert(schema.cleaningTasks).values({ title: "Turnover", kind: "turnover", dueAt: new Date(), checklist: ["Strip bed", "Vacuum"] }).returning();
    const a0 = await bal("Ada");
    await h.toggleChecklist(fd({ id: String(t.id), index: "0" }));
    expect((await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, t.id)))[0].status).toBe("todo");
    await h.toggleChecklist(fd({ id: String(t.id), index: "1" }));
    const done = (await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, t.id)))[0];
    expect(done).toMatchObject({ status: "done", autoCompleted: true, creditedUserId: ids.Ada });
    expect(await bal("Ada")).toBe(a0 + 10);
    await h.toggleChecklist(fd({ id: String(t.id), index: "1" }));
    const re = (await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, t.id)))[0];
    expect(re).toMatchObject({ status: "todo", autoCompleted: false, creditedUserId: null });
    expect(await bal("Ada")).toBe(a0);
  });
});
