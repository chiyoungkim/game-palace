import path from "node:path";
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
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

describe("chore actions", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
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
    const rows = await db
      .insert(schema.users)
      .values([
        { name: "Ada Admin", email: "ada@example.com", role: "admin" },
        { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
      ])
      .returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
  });

  it("visitors are refused by every chore action and nothing changes", async () => {
    currentUid = ids.Vic;
    const a = await import("@/app/actions/chores");
    const calls: (() => Promise<unknown>)[] = [
      () => a.saveChore(null, fd({ title: "Evil", scheduleType: "one_off", dueDate: "2026-12-01" })),
      () => a.deleteChore(fd({ id: "1" })),
      () => a.completeChore(fd({ id: "1" })),
      () => a.skipChore(fd({ id: "1" })),
      () => a.snoozeChore(fd({ id: "1", preset: "1d" })),
      () => a.unsnoozeChore(fd({ id: "1" })),
      () => a.deleteChoreCompletion(fd({ id: "1" })),
      () => a.setIncludeChoresInCalendar(fd({})),
    ];
    for (const c of calls) await expect(c()).rejects.toThrow("Forbidden");
    currentUid = null;
    await expect(a.completeChore(fd({ id: "1" }))).rejects.toThrow("Forbidden");
    expect(await db.select().from(schema.chores)).toHaveLength(0);
  });

  it("admins can create each schedule type, validated", async () => {
    currentUid = ids.Ada;
    const { saveChore } = await import("@/app/actions/chores");
    expect((await saveChore(null, fd({ title: "Recycling", area: "Kitchen", scheduleType: "fixed", recurrence: "weekly", weekdays: ["2", "5"], active: "on" })))?.ok).toBe(true);
    expect((await saveChore(null, fd({ title: "Filter", scheduleType: "after_completion", intervalCount: "90", intervalUnit: "days", active: "on", activeMonths: ["5", "6"] })))?.ok).toBe(true);
    expect((await saveChore(null, fd({ title: "Oven", scheduleType: "one_off", dueDate: "2026-12-01", active: "on" })))?.ok).toBe(true);
    expect((await saveChore(null, fd({ title: "Second Saturday", scheduleType: "fixed", recurrence: "monthly_by_weekday", weekOfMonth: "2", weekdays: "6", active: "on" })))?.ok).toBe(true);
    expect((await saveChore(null, fd({ title: "No days", scheduleType: "fixed", recurrence: "weekly", active: "on" })))?.error).toMatch(/day/i);
    expect((await saveChore(null, fd({ title: "No date", scheduleType: "one_off", active: "on" })))?.error).toMatch(/date/i);
    expect((await saveChore(null, fd({ title: "Bad assignee", scheduleType: "one_off", dueDate: "2026-12-01", assigneeUserId: String(ids.Vic) })))?.error).toMatch(/admin/i);
    const rows = await db.select().from(schema.chores);
    expect(rows.map((r) => r.title).sort()).toEqual(["Filter", "Oven", "Recycling", "Second Saturday"]);
    expect(rows.find((r) => r.title === "Recycling")?.weekdays).toEqual([2, 5]);
    expect(rows.find((r) => r.title === "Filter")?.activeMonths).toEqual([5, 6]);
  });

  it("completing records who, note and cost; one-off is then done; history removal works", async () => {
    currentUid = ids.Ada;
    const { completeChore, deleteChoreCompletion } = await import("@/app/actions/chores");
    const { nextDue } = await import("@/lib/chores");
    const oven = (await db.select().from(schema.chores)).find((c) => c.title === "Oven")!;
    await completeChore(fd({ id: String(oven.id), note: "Scrubbed", cost: "$12.50" }));
    const comps = await db.select().from(schema.choreCompletions);
    expect(comps).toHaveLength(1);
    expect(comps[0]).toMatchObject({ choreId: oven.id, doneByUserId: ids.Ada, note: "Scrubbed", cost: "12.50", skipped: false });
    expect(nextDue(oven, comps, new Date(), "America/New_York").state).toBe("done");
    await deleteChoreCompletion(fd({ id: String(comps[0].id) }));
    expect(await db.select().from(schema.choreCompletions)).toHaveLength(0);
  });

  it("skip only applies to fixed chores and snooze hides until the date", async () => {
    currentUid = ids.Ada;
    const { skipChore, snoozeChore } = await import("@/app/actions/chores");
    const { nextDue } = await import("@/lib/chores");
    const all = await db.select().from(schema.chores);
    const rec = all.find((c) => c.title === "Recycling")!;
    const filter = all.find((c) => c.title === "Filter")!;
    await skipChore(fd({ id: String(filter.id) }));
    expect(await db.select().from(schema.choreCompletions)).toHaveLength(0); // not fixed: ignored
    await skipChore(fd({ id: String(rec.id) }));
    const comps = await db.select().from(schema.choreCompletions);
    expect(comps).toHaveLength(1);
    expect(comps[0]).toMatchObject({ skipped: true });
    await snoozeChore(fd({ id: String(rec.id), preset: "1w" }));
    const after = (await db.select().from(schema.chores)).find((c) => c.id === rec.id)!;
    expect(after.snoozedUntil).not.toBeNull();
    expect(nextDue(after, comps, new Date(), "America/New_York").state).toBe("snoozed");
  });
});
