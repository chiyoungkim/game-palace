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
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};

describe("kitchen + expansions (real DB)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const asUser = (n: string | null) => { currentUid = n ? ids[n] : null; };
  let week = "";
  let dayInStay = "";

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
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
      { name: "Pia Partner", email: "pia@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    const { ensureSettings } = await import("@/lib/data");
    const { currentWeekStart } = await import("@/lib/meals");
    const { shiftDayKey } = await import("@/lib/time");
    const s = await ensureSettings();
    week = currentWeekStart(new Date(), s.timezone);
    dayInStay = shiftDayKey(week, 2);
    const { parseLocalInput } = await import("@/lib/time");
    const [room] = await db.insert(schema.rooms).values({ name: "Loft", sleeps: 2, kind: "house" }).returning();
    await db.insert(schema.stays).values({ guestId: ids.Vic, partnerGuestId: ids.Pia, roomId: room.id, arriveAt: parseLocalInput(`${shiftDayKey(week, 1)}T15:00`, s.timezone), departAt: parseLocalInput(`${shiftDayKey(week, 4)}T11:00`, s.timezone), status: "approved" });
    await db.insert(schema.guestFavorites).values([
      { userId: ids.Vic, category: "drink", item: "LaCroix", notes: "lime" },
      { userId: ids.Pia, category: "drink", item: "lacroix", notes: "Lime" },
      { userId: ids.Pia, category: "snack", item: "Takis" },
    ]);
  });

  it("every kitchen action is refused for visitors and signed-out callers", async () => {
    const k = await import("@/app/actions/kitchen");
    for (const who of ["Vic", null]) {
      asUser(who);
      await expect(k.saveRecipe(null, fd({ name: "x" }))).rejects.toThrow("Forbidden");
      await expect(k.saveMealEntry(null, fd({ date: dayInStay, slot: "dinner", freeText: "x" }))).rejects.toThrow("Forbidden");
      await expect(k.generateGroceryList(null, fd({ weekStart: week }))).rejects.toThrow("Forbidden");
      await expect(k.addManualGroceryItem(null, fd({ weekStart: week, line: "milk" }))).rejects.toThrow("Forbidden");
      await expect(k.saveStaples(null, fd({ staples: "milk" }))).rejects.toThrow("Forbidden");
      await expect(k.addGroceryRunChore(null, fd({ date: dayInStay }))).rejects.toThrow("Forbidden");
      await expect(k.toggleGroceryItem(fd({ id: "1", checked: "true" }))).rejects.toThrow("Forbidden");
      await expect(k.deleteRecipe(fd({ id: "1" }))).rejects.toThrow("Forbidden");
    }
    expect(await db.select().from(schema.recipes)).toHaveLength(0);
  });

  it("recipes parse ingredient lines and keep edited aisles; meal plan shows headcount from approved stays", async () => {
    const k = await import("@/app/actions/kitchen");
    asUser("Ada");
    const res = await k.saveRecipe(null, fd({ name: "Tacos", servings: "4", ingredients: "1 lb ground beef\n\n8 tortillas\nsalt", aisles: ["meat", "bakery", "household"], tags: "Dinner, Mexican" }));
    expect(res).toMatchObject({ ok: true });
    const [r] = await db.select().from(schema.recipes);
    expect(r.ingredients.map((i) => [i.name, i.aisle])).toEqual([["ground beef", "meat"], ["tortillas", "bakery"], ["salt", "household"]]);
    expect(r.tags).toEqual(["dinner", "mexican"]);
    expect(await k.saveMealEntry(null, fd({ date: dayInStay, slot: "dinner", recipeId: String(r.id) }))).toMatchObject({ ok: true });
    expect(await k.saveMealEntry(null, fd({ date: dayInStay, slot: "lunch" }))).toMatchObject({ error: expect.stringMatching(/recipe/i) });
    const { loadMealWeek } = await import("@/lib/kitchen-data");
    const w = await loadMealWeek(week);
    const day = w.days.find((d) => d.date === dayInStay)!;
    expect(day.headcount).toBe(4); // 2 hosts + Vic & Pia
    expect(w.days[0].headcount).toBe(2);
    expect(day.entries[0]).toMatchObject({ title: "Tacos", servings: 4, override: null });
    expect(day.people.map((p) => p.name).sort()).toEqual(["Pia Partner", "Vic Visitor"]);
    expect(day.people.find((p) => p.name === "Pia Partner")!.likes).toContain("Takis");
  });

  it("generates the list, merges favorites across the couple, and regenerate keeps manual + checked items", async () => {
    const k = await import("@/app/actions/kitchen");
    const { eq } = await import("drizzle-orm");
    asUser("Ada");
    expect(await k.generateGroceryList(null, fd({ weekStart: week }))).toMatchObject({ ok: true });
    let items = await db.select().from(schema.groceryItems);
    const beef = items.find((i) => i.name === "ground beef")!;
    expect(beef.qty).toBe(1); // 4 servings / recipe of 4
    const lacroix = items.filter((i) => /lacroix/i.test(i.name));
    expect(lacroix).toHaveLength(1);
    expect(lacroix[0].sources.join(" ")).toMatch(/Vic/);
    expect(lacroix[0].sources.join(" ")).toMatch(/Pia/);
    await k.addManualGroceryItem(null, fd({ weekStart: week, line: "2 lb apples" }));
    await k.toggleGroceryItem(fd({ id: String(beef.id), checked: "true" }));
    // remove the planned meal; the checked beef stays, the unchecked tortillas go, manual remains
    await db.delete(schema.mealPlanEntries);
    await k.generateGroceryList(null, fd({ weekStart: week }));
    items = await db.select().from(schema.groceryItems);
    const names = items.map((i) => i.name);
    expect(names).toContain("ground beef");
    expect(names).not.toContain("tortillas");
    expect(names).toContain("2 lb apples".replace("2 lb ", ""));
    expect((await db.select().from(schema.groceryItems).where(eq(schema.groceryItems.id, beef.id)))[0].checked).toBe(true);
    // staples and the grocery-run chore
    expect(await k.saveStaples(null, fd({ staples: "1 gallon milk\ncoffee | biweekly" }))).toMatchObject({ ok: true });
    expect((await db.select().from(schema.settings))[0].staples.map((s) => s.frequency)).toEqual(["weekly", "biweekly"]);
    expect(await k.addGroceryRunChore(null, fd({ date: dayInStay }))).toMatchObject({ ok: true });
    expect((await db.select().from(schema.chores)).find((c) => c.title === "Grocery run")).toMatchObject({ scheduleType: "one_off", dueDate: dayInStay });
  });

  it("deleting a base game keeps its expansions (parent becomes null); requests normalize to the base", async () => {
    const { eq } = await import("drizzle-orm");
    const { resolveGameTarget } = await import("@/lib/expansions-data");
    const [base] = await db.insert(schema.games).values({ name: "Wingspan", kind: "board" }).returning();
    const [e1, e2] = await db.insert(schema.games).values([
      { name: "Wingspan: EU", kind: "board", parentGameId: base.id, isExpansion: true },
      { name: "Wingspan: Asia", kind: "board", parentGameId: base.id, isExpansion: true },
    ]).returning();
    expect(await resolveGameTarget(e1.id, [])).toEqual({ gameId: base.id, expansionIds: [e1.id] });
    expect(await resolveGameTarget(base.id, [e2.id, 99999])).toEqual({ gameId: base.id, expansionIds: [e2.id] });
    expect(await resolveGameTarget(424242, [])).toBeNull();
    await db.delete(schema.games).where(eq(schema.games.id, base.id));
    const left = await db.select().from(schema.games).where(eq(schema.games.id, e1.id));
    expect(left[0]).toMatchObject({ parentGameId: null, isExpansion: true });
  });

  it("saving a game rejects self-parent, cycles and expansion parents", async () => {
    const lib = await import("@/app/actions/library");
    asUser("Ada");
    const [a] = await db.insert(schema.games).values({ name: "Base A", kind: "board" }).returning();
    const [b] = await db.insert(schema.games).values({ name: "Exp B", kind: "board", isExpansion: true, parentGameId: a.id }).returning();
    const base = { kind: "board", tags: "" };
    expect(await lib.saveGame(null, fd({ ...base, id: String(a.id), name: "Base A", parentGameId: String(a.id) }))).toMatchObject({ error: expect.any(String) });
    expect(await lib.saveGame(null, fd({ ...base, id: String(a.id), name: "Base A", parentGameId: String(b.id) }))).toMatchObject({ error: expect.any(String) });
    await expect(lib.saveGame(null, fd({ ...base, id: String(b.id), name: "Exp B", isExpansion: "on", parentGameId: String(a.id) }))).rejects.toThrow("NEXT_REDIRECT:/library");
  });

  it("a game request can include expansions and the admin-facing row keeps them", async () => {
    const portal = await import("@/app/actions/portal");
    const [a] = await db.select().from(schema.games).limit(1);
    const kids = await db.insert(schema.games).values({ name: `${a.name}: Extra`, kind: "board", isExpansion: true, parentGameId: a.id }).returning();
    asUser("Vic");
    expect(await portal.requestGame(null, fd({ gameId: String(a.id), kind: "suggest", expansionIds: [String(kids[0].id), "99999"] }))).toMatchObject({ ok: true });
    const row = (await db.select().from(schema.gameRequests)).at(-1)!;
    expect(row.gameId).toBe(a.id);
    expect(row.expansionIds).toEqual([kids[0].id]);
  });
});
