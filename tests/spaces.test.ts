import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { generateCleaningTasks, isHeadingItem, spaceHeading } from "@/lib/rules/cleaning";
import { at } from "./helpers";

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

describe("turnover with linked spaces (pure)", () => {
  const rooms = [
    { id: 1, name: "Blue room", linkedSpaceIds: [10] },
    { id: 2, name: "Green room", linkedSpaceIds: [10] },
    { id: 3, name: "Loft", linkedSpaceIds: [11], turnoverChecklist: ["Custom A", "Custom B"] },
  ];
  const spaces = [{ id: 10, name: "Bathroom", floor: "upstairs", spaceType: "bathroom" }, { id: 11, name: "Loft bath", floor: null, turnoverChecklist: ["Scrub tub"] }];
  const settings = { emptyRoomResetDays: 14 };
  const s = (id: number, roomId: number, a: number, d: number) => ({ id, roomId, arriveAt: at(a), departAt: at(d) });
  it("appends a heading and the bathroom items inside the same turnover task", () => {
    const t = generateCleaningTasks([s(1, 1, 0, 48)], [], rooms, settings, [], new Date(0), { spaces });
    const turnover = t.find((x) => x.kind === "turnover")!;
    expect(turnover.checklist).toContain(spaceHeading(spaces[0]));
    expect(spaceHeading(spaces[0])).toBe("## Bathroom (upstairs)");
    const heading = turnover.checklist.findIndex(isHeadingItem);
    expect(turnover.checklist.slice(heading + 1).length).toBeGreaterThan(0);
    expect(t.filter((x) => x.kind === "turnover")).toHaveLength(1);
  });
  it("lists a shared bathroom once per day, but again on another day", () => {
    const t = generateCleaningTasks([s(1, 1, 0, 48), s(2, 2, 0, 50), s(3, 1, 100, 150)], [], rooms, settings, [], new Date(0), { spaces, tz: "UTC" });
    const heads = (id: number) => t.find((x) => x.autoKey === `turnover:stay:${id}`)!.checklist.filter(isHeadingItem).length;
    expect([heads(1), heads(2), heads(3)]).toEqual([1, 0, 1]);
  });
  it("per-room override and per-space override replace the defaults; settings change the default", () => {
    const t = generateCleaningTasks([s(1, 3, 0, 48), s(2, 1, 0, 48)], [], rooms, settings, [], new Date(0), { spaces, turnover: ["Only this"], space: ["Bath default"] });
    expect(t.find((x) => x.autoKey === "turnover:stay:1")!.checklist).toEqual(["Custom A", "Custom B", "## Loft bath", "Scrub tub"]);
    expect(t.find((x) => x.autoKey === "turnover:stay:2")!.checklist).toEqual(["Only this", "## Bathroom (upstairs)", "Bath default"]);
  });
  it("a missing/unknown linked space is ignored and ", () => {
    const t = generateCleaningTasks([s(1, 1, 0, 48)], [], [{ id: 1, name: "Blue room", linkedSpaceIds: [99] }], settings, [], new Date(0), { spaces });
    expect(t.find((x) => x.kind === "turnover")!.checklist.some(isHeadingItem)).toBe(false);
  });
});

describe("spaces, checklists and import against the database", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const rid: Record<string, number> = {};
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
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
  });

  it("admins create spaces and link a guest room; loadHouse keeps spaces out of the bookable rooms", async () => {
    currentUid = ids.Ada;
    const { saveRoom } = await import("@/app/actions/people");
    expect((await saveRoom(null, fd({ name: "Upstairs bathroom", kind: "space", floor: "Upstairs", spaceType: "bathroom", sleeps: "4", active: "on" })))?.ok).toBe(true);
    expect((await saveRoom(null, fd({ name: "Kitchen", kind: "space", spaceType: "kitchen", active: "on" })))?.ok).toBe(true);
    const spaces = await db.select().from(schema.rooms);
    rid.bath = spaces.find((r) => r.name === "Upstairs bathroom")!.id;
    rid.kitchen = spaces.find((r) => r.name === "Kitchen")!.id;
    expect(spaces.filter((r) => r.kind === "space").every((r) => r.sleeps == null)).toBe(true);
    expect((await saveRoom(null, fd({ name: "Blue room", kind: "house", sleeps: "2", linkedSpaceIds: [String(rid.bath), String(rid.kitchen)], active: "on" })))?.ok).toBe(true);
    expect((await saveRoom(null, fd({ name: "Green room", kind: "house", sleeps: "2", linkedSpaceIds: String(rid.bath), active: "on" })))?.ok).toBe(true);
    const all = await db.select().from(schema.rooms);
    rid.blue = all.find((r) => r.name === "Blue room")!.id;
    rid.green = all.find((r) => r.name === "Green room")!.id;
    expect(all.find((r) => r.id === rid.blue)!.linkedSpaceIds).toEqual([rid.bath, rid.kitchen]);
    const { loadHouse } = await import("@/lib/data");
    const house = await loadHouse();
    expect(house.rooms.map((r) => r.name).sort()).toEqual(["Blue room", "Green room"]);
    expect(house.spaces.map((r) => r.name).sort()).toEqual(["Kitchen", "Upstairs bathroom"]);
  });

  it("linking only accepts spaces, and a visitor cannot touch any of this", async () => {
    currentUid = ids.Ada;
    const { saveRoom } = await import("@/app/actions/people");
    await saveRoom(null, fd({ name: "Red room", kind: "house", sleeps: "2", linkedSpaceIds: [String(rid.blue), String(rid.bath)], active: "on" }));
    expect((await db.select().from(schema.rooms)).find((r) => r.name === "Red room")!.linkedSpaceIds).toEqual([rid.bath]);
    currentUid = ids.Vic;
    await expect(saveRoom(null, fd({ name: "Evil", kind: "space", active: "on" }))).rejects.toThrow("Forbidden");
  });

  it("a stay cannot be placed in a space", async () => {
    currentUid = ids.Ada;
    const { assignRoom, saveStay } = await import("@/app/actions/stays");
    const [st] = await db.insert(schema.stays).values({ guestId: ids.Vic, roomId: rid.blue, arriveAt: new Date(Date.now() + 5 * 864e5), departAt: new Date(Date.now() + 7 * 864e5), status: "requested", source: "host" }).returning();
    await assignRoom(fd({ id: String(st.id), roomId: String(rid.bath) }));
    expect((await db.select().from(schema.stays))[0].roomId).toBe(rid.blue);
    const r = await saveStay(null, fd({ id: String(st.id), guestId: String(ids.Vic), roomId: String(rid.bath), arriveAt: "2030-01-01T15:00", departAt: "2030-01-03T11:00", visibility: "public" }));
    expect(r?.error).toMatch(/space/i);
  });

  it("approving a stay puts the bathroom section in the turnover task, and it is a snapshot", async () => {
    currentUid = ids.Ada;
    const { approveStay } = await import("@/app/actions/stays");
    const [st] = await db.select().from(schema.stays);
    const res = await approveStay(null, fd({ id: String(st.id), override: "on" }));
    expect(res?.ok).toBe(true);
    const turnover = (await db.select().from(schema.cleaningTasks)).find((t) => t.kind === "turnover")!;
    expect(turnover.checklist).toContain("## Bathroom (upstairs)");
    expect(turnover.checklist).toContain("## Kitchen");
    expect((await db.select().from(schema.cleaningTasks)).every((t) => t.roomId !== rid.bath)).toBe(true);
    // settings change: existing task keeps its list, defaults update
    const { saveChecklistSettings } = await import("@/app/actions/chores");
    await saveChecklistSettings(null, fd({ turnover: "Only new thing", space: "", preArrival: "" }));
    const { syncCleaning } = await import("@/lib/sync");
    await syncCleaning();
    const again = (await db.select().from(schema.cleaningTasks)).find((t) => t.id === turnover.id)!;
    expect(again.checklist).toEqual(turnover.checklist);
    expect((await db.select().from(schema.settings))[0].turnoverChecklist).toEqual(["Only new thing"]);
  });

  it("checklist progress is per occurrence; Done with markAll ticks the rest; the next occurrence is clean", async () => {
    currentUid = ids.Ada;
    const { saveChore, toggleChoreItem, completeChore } = await import("@/app/actions/chores");
    const items = ["a", "b", "c"].map((t, i) => ({ id: `i${i}`, text: t }));
    expect((await saveChore(null, fd({ title: "Bath clean", scheduleType: "fixed", recurrence: "weekly", weekdays: "6", roomId: String(rid.bath), checklist: JSON.stringify(items), active: "on" })))?.ok).toBe(true);
    const chore = (await db.select().from(schema.chores)).find((c) => c.title === "Bath clean")!;
    expect(chore.roomId).toBe(rid.bath);
    expect(chore.checklist.map((i) => i.text)).toEqual(["a", "b", "c"]);
    await toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-11-07", itemId: "i0" }));
    await toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-11-07", itemId: "i1" }));
    await toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-11-07", itemId: "i1" })); // untick
    await toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-11-07", itemId: "nope" })); // ignored
    const prog = () => db.select().from(schema.choreChecklistProgress);
    expect((await prog()).map((p) => p.itemId)).toEqual(["i0"]);
    await completeChore(fd({ id: String(chore.id), forDate: "2026-11-07", markAll: "on" }));
    expect((await prog()).filter((p) => p.occurrenceKey === "2026-11-07")).toHaveLength(3);
    expect((await prog()).filter((p) => p.occurrenceKey === "2026-11-14")).toHaveLength(0);
    currentUid = ids.Vic;
    await expect(toggleChoreItem(fd({ id: String(chore.id), occurrence: "2026-11-14", itemId: "i0" }))).rejects.toThrow("Forbidden");
  });

  it("several rooms: one chore with an item per room, or a separate chore per room", async () => {
    currentUid = ids.Ada;
    const { saveChore } = await import("@/app/actions/chores");
    const base = { scheduleType: "fixed", recurrence: "weekly", weekdays: "6", active: "on", spaceIds: [String(rid.bath), String(rid.kitchen)] };
    expect((await saveChore(null, fd({ ...base, title: "Wipe down", applyMode: "one", checklist: "[]" })))?.ok).toBe(true);
    expect((await saveChore(null, fd({ ...base, title: "Dust", applyMode: "one", repeat: "on", checklist: JSON.stringify([{ id: "x", text: "Dust" }]) })))?.ok).toBe(true);
    expect((await saveChore(null, fd({ ...base, title: "Sweep", applyMode: "each", checklist: JSON.stringify([{ id: "y", text: "Sweep floor" }]) })))?.ok).toBe(true);
    const chores = await db.select().from(schema.chores);
    const one = chores.find((c) => c.title === "Wipe down")!;
    expect(one.roomId).toBeNull();
    expect(one.checklist.map((i) => i.spaceId)).toEqual([rid.bath, rid.kitchen]);
    const rep = chores.find((c) => c.title === "Dust")!;
    expect(rep.checklist.map((i) => [i.text, i.spaceId])).toEqual([["Dust (Upstairs bathroom)", rid.bath], ["Dust (Kitchen)", rid.kitchen]]);
    const each = chores.filter((c) => c.title.endsWith("— Sweep"));
    expect(each.map((c) => c.title).sort()).toEqual(["Kitchen — Sweep", "Upstairs bathroom — Sweep"]);
    expect(each.map((c) => c.roomId).sort()).toEqual([rid.bath, rid.kitchen].sort());
    expect(each.every((c) => c.checklist.length === 1 && c.checklist[0].text === "Sweep floor")).toBe(true);
    // external rooms cannot hold chores
    const [ext] = await db.insert(schema.rooms).values({ name: "Mia", kind: "external", locationLabel: "Mia's" }).returning();
    expect((await saveChore(null, fd({ title: "x", scheduleType: "one_off", dueDate: "2026-12-01", roomId: String(ext.id) })))?.error).toBeTruthy();
  });

  it("'Create spaces from areas' needs confirmation, reuses same-named spaces, and moves the chores", async () => {
    currentUid = ids.Ada;
    const { createSpacesFromAreas, saveChore } = await import("@/app/actions/chores");
    await saveChore(null, fd({ title: "Weed", area: "Garden", scheduleType: "one_off", dueDate: "2026-12-01" }));
    await saveChore(null, fd({ title: "Prune", area: "garden", scheduleType: "one_off", dueDate: "2026-12-01" }));
    await saveChore(null, fd({ title: "Mop", area: "kitchen", scheduleType: "one_off", dueDate: "2026-12-01" }));
    await createSpacesFromAreas(fd({}));
    expect((await db.select().from(schema.chores)).find((c) => c.title === "Weed")!.roomId).toBeNull();
    await createSpacesFromAreas(fd({ confirm: "yes" }));
    const chores = await db.select().from(schema.chores);
    const rooms = await db.select().from(schema.rooms);
    const garden = rooms.filter((r) => r.name.toLowerCase() === "garden");
    expect(garden).toHaveLength(1);
    expect(garden[0].kind).toBe("space");
    expect(chores.find((c) => c.title === "Weed")!.roomId).toBe(garden[0].id);
    expect(chores.find((c) => c.title === "Prune")!.roomId).toBe(garden[0].id);
    expect(chores.find((c) => c.title === "Mop")!.roomId).toBe(rid.kitchen);
    expect(rooms.filter((r) => r.name === "Kitchen")).toHaveLength(1);
  });

  const TEXT = "## Guest bath\nweekly: toilet, sink\nmonthly: grout\n## Whole house\nweekly (Tue): bins\n";
  it("import: preview writes nothing; commit creates spaces and chores atomically; re-import skips; merge adds missing items", async () => {
    currentUid = ids.Ada;
    const { previewChoreImport, commitChoreImport } = await import("@/app/actions/chores");
    const before = (await db.select().from(schema.chores)).length;
    const pv = (await previewChoreImport(TEXT, {}))!;
    expect(pv.ok).toBe(true);
    expect((pv.data as { newSpaces: string[] }).newSpaces).toEqual(["Guest bath"]);
    expect((await db.select().from(schema.chores)).length).toBe(before);
    const res = (await commitChoreImport(TEXT, { opts: {} }))!;
    expect(res.ok).toBe(true);
    let chores = await db.select().from(schema.chores);
    const bath = (await db.select().from(schema.rooms)).find((r) => r.name === "Guest bath")!;
    expect(bath.kind).toBe("space");
    const weekly = chores.find((c) => c.title === "Guest bath — weekly clean")!;
    expect(weekly.roomId).toBe(bath.id);
    expect(weekly.checklist.map((i) => i.text)).toEqual(["Toilet", "Sink"]);
    expect(chores.length).toBe(before + 3);
    // idempotent
    await commitChoreImport(TEXT, { opts: {} });
    expect((await db.select().from(schema.chores)).length).toBe(before + 3);
    expect((await db.select().from(schema.rooms)).filter((r) => r.name === "Guest bath")).toHaveLength(1);
    // merge
    const more = "## Guest bath\nweekly: toilet, sink, mirror\n";
    const pv2 = (await previewChoreImport(more, {}))!.data as { chores: { key: string; duplicate: { missing: string[] } | null }[] };
    expect(pv2.chores[0].duplicate!.missing).toEqual(["Mirror"]);
    await commitChoreImport(more, { opts: {}, edits: { [pv2.chores[0].key]: { dup: "merge" } } });
    chores = await db.select().from(schema.chores);
    expect(chores.find((c) => c.id === weekly.id)!.checklist.map((i) => i.text)).toEqual(["Toilet", "Sink", "Mirror"]);
    expect(chores.find((c) => c.id === weekly.id)!.checklist[0].id).toBe(weekly.checklist[0].id);
  });

  it("import: edited titles, unticked rows and bad input are handled; visitors are refused", async () => {
    currentUid = ids.Ada;
    const { previewChoreImport, commitChoreImport } = await import("@/app/actions/chores");
    expect((await previewChoreImport("   ", {}))!.error).toBeTruthy();
    expect((await commitChoreImport("x".repeat(70_000), { opts: {} }))!.error).toBeTruthy();
    const text = "## Attic\nweekly: dust\nmonthly: sweep\n";
    const pv = (await previewChoreImport(text, {}))!.data as { chores: { key: string }[] };
    const r = (await commitChoreImport(text, { opts: {}, edits: { [pv.chores[0].key]: { title: "Attic dusting" }, [pv.chores[1].key]: { skip: true } } }))!;
    expect(r.ok).toBe(true);
    const titles = (await db.select().from(schema.chores)).map((c) => c.title);
    expect(titles).toContain("Attic dusting");
    expect(titles.some((t) => t.startsWith("Attic — "))).toBe(false);
    currentUid = ids.Vic;
    await expect(commitChoreImport(text, { opts: {} })).rejects.toThrow("Forbidden");
    await expect(previewChoreImport(text, {})).rejects.toThrow("Forbidden");
  });
});
