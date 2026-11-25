import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const DAY = 86400_000;

describe("Brain notes: visibility, search and tabs (real PGlite)", () => {
  let brain: typeof import("@/lib/brain");
  let knowledge: typeof import("@/lib/knowledge");
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const viewer = (n: string, role: "admin" | "visitor" = "visitor") => ({ id: ids[n], role, name: n });
  const now = new Date();

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    brain = await import("@/lib/brain");
    knowledge = await import("@/lib/knowledge");
    const users = await db.insert(schema.users).values([
      { name: "Ada Admin", email: "ada@example.com", role: "admin" },
      { name: "Stay Guest", email: "stay@example.com", role: "visitor" },
      { name: "Plain Guest", email: "plain@example.com", role: "visitor" },
      { name: "Elsewhere Guest", email: "else@example.com", role: "visitor" },
      { name: "Past Guest", email: "past@example.com", role: "visitor" },
    ]).returning();
    for (const u of users) ids[u.name.split(" ")[0]] = u.id;
    const [house, ext] = await db.insert(schema.rooms).values([{ name: "Den", sleeps: 2, kind: "house" }, { name: "Mia's", kind: "external" }]).returning();
    const stay = (guestId: number, roomId: number, startDays: number, endDays: number, status: "approved" | "requested" = "approved") => ({ guestId, roomId, arriveAt: new Date(now.getTime() + startDays * DAY), departAt: new Date(now.getTime() + endDays * DAY), status });
    const rows = await db.insert(schema.stays).values([
      stay(ids.Stay, house.id, -1, 2),
      stay(ids.Elsewhere, ext.id, -1, 2),
      stay(ids.Past, house.id, -10, -5), // left more than a day ago
    ]).returning();
    await db.insert(schema.stayGuests).values(rows.map((s) => ({ stayId: s.id, userId: s.guestId, isPrimary: true, sortOrder: 0 })));
    await brain.createNote({ title: "Wi-Fi", body: "Network palace-guest, password on the fridge", tags: ["house", "wifi"], visibility: "everyone_signed_in" }, ids.Ada);
    await brain.createNote({ title: "Door code", body: "The code is 4821 and the lockbox is by the gate", tags: ["house"], visibility: "staying_guests" }, ids.Ada);
    await brain.createNote({ title: "Surprise party", body: "Plan Sam's surprise: cake from Prantl's (secret!)", tags: ["party"], visibility: "admins_only" }, ids.Ada);
    await brain.createNote({ body: "untagged thought about propane", visibility: "admins_only" }, ids.Ada);
    const old = await brain.createNote({ title: "Old rules", body: "archived wifi rules", tags: ["house"], visibility: "everyone_signed_in" }, ids.Ada);
    await brain.updateNote(old.id, { archived: true });
  });

  it("normalizes tags", () => {
    expect(brain.normalizeTags(["#Wi-Fi Tips", "wi-fi  tips", " ", "A".repeat(80)])).toEqual(["wi-fi-tips", "a".repeat(32)]);
    expect(brain.normalizeTags("one, Two ,two\nthree")).toEqual(["one", "two", "three"]);
    expect(brain.normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(12);
  });

  describe("who can see which note (the same rule as guide sections)", () => {
    const titles = async (n: string, role: "admin" | "visitor" = "visitor") => (await knowledge.loadExposedNotes(viewer(n, role), now)).map((x) => x.title ?? x.body).sort();
    it("an admin sees every live note, including admins_only", async () => {
      expect(await titles("Ada", "admin")).toEqual(["Door code", "Surprise party", "Wi-Fi", "untagged thought about propane"].sort());
    });
    it("a visitor with a current house stay sees everyone_signed_in + staying_guests, never admins_only or archived", async () => {
      expect(await titles("Stay")).toEqual(["Door code", "Wi-Fi"]);
    });
    it("a visitor without a stay, with only an external stay, or who left over a day ago sees only everyone_signed_in", async () => {
      for (const n of ["Plain", "Elsewhere", "Past"]) expect(await titles(n)).toEqual(["Wi-Fi"]);
    });
    it("even an admin passed as a visitor never gets admins_only (guest view)", async () => {
      expect(await titles("Ada", "visitor")).toEqual(["Wi-Fi"]);
    });
    it("guide sections and notes use the same rule", async () => {
      const { allowedVisibilities, canSeeGuideSection } = await import("@/lib/guide");
      const { attachGuests } = await import("@/lib/stay-guests");
      const stays = await attachGuests(await db.select().from(schema.stays));
      const rooms = await db.select().from(schema.rooms);
      const houseIds = new Set(rooms.filter((r) => r.kind === "house").map((r) => r.id));
      const portal = await import("@/lib/portal-data");
      for (const who of ["Stay", "Plain", "Elsewhere", "Past"]) {
        const allowed = await portal.loadAllowedVisibilities(viewer(who), now);
        expect(allowed).toEqual(allowedVisibilities(viewer(who), stays, houseIds, now));
        for (const vis of ["everyone_signed_in", "staying_guests", "admins_only"] as const) expect(canSeeGuideSection(viewer(who), { visibility: vis }, stays, houseIds, now)).toBe(allowed.includes(vis));
      }
      expect(allowedVisibilities(null, stays, houseIds, now)).toEqual([]);
    });
    it("search over exposed notes cannot reach an admins_only note", async () => {
      const found = await knowledge.searchKnowledge(viewer("Stay"), now, "surprise party cake secret");
      expect(JSON.stringify(found.results)).not.toMatch(/Prantl|surprise/i);
      const ok = await knowledge.searchKnowledge(viewer("Stay"), now, "lockbox");
      expect(JSON.stringify(ok.results)).toContain("4821");
      const no = await knowledge.searchKnowledge(viewer("Plain"), now, "lockbox");
      expect(JSON.stringify(no.results)).not.toContain("4821");
    });
  });

  describe("full-text search", () => {
    const find = async (q: string) => (await brain.queryNotes({ q })).map((n) => n.title ?? n.body);
    it("finds by word, stemming, phrase and tag text", async () => {
      expect(await find("password")).toEqual(["Wi-Fi"]);
      expect(await find("lockbox gates")).toContain("Door code");
      expect(await find('"surprise party"')).toEqual(["Surprise party"]);
      expect(await find("wifi")).toContain("Wi-Fi");
    });
    it("finds partial words and supports -exclusion", async () => {
      expect(await find("prop")).toEqual(["untagged thought about propane"]);
      expect(await find("house -door")).not.toContain("Door code");
    });
    it.each(["(", ")", '"', '"unterminated', ":*", "&", "|", "!", "a & | b", "foo:*bar", "'; drop table brain_notes; --", "\\", "%", "_", "[a-z]+", ".*", "\u0000nul", "x".repeat(5000), "((((", "<->", "!!!:::"])("never crashes on %j", async (q) => {
      await expect(brain.queryNotes({ q })).resolves.toBeInstanceOf(Array);
      await expect(knowledge.searchKnowledge(viewer("Stay"), now, q)).resolves.toBeTruthy();
    });
    it("treats % and _ and regex characters literally", async () => {
      expect(await find("%")).toEqual([]);
      expect(await find(".*")).toEqual([]);
      expect(await find("[a-z]+")).toEqual([]);
    });
    it("the table is intact after hostile input", async () => {
      expect((await brain.queryNotes({ archived: "any" })).length).toBe(5);
    });
    it("tag filter requires every tag", async () => {
      expect((await brain.queryNotes({ tags: ["house"] })).length).toBe(2);
      expect((await brain.queryNotes({ tags: ["house", "wifi"] })).map((n) => n.title)).toEqual(["Wi-Fi"]);
    });
  });

  describe("tabs", () => {
    it("built-in tabs filter as named", async () => {
      const saved = await brain.listTabs();
      const run = async (tab: string) => (await brain.queryNotes(brain.tabQuery(tab, saved, {}))).map((n) => n.title ?? n.body).sort();
      expect(await run("all")).toHaveLength(4);
      expect(await run("untagged")).toEqual(["untagged thought about propane"]);
      expect(await run("shared")).toEqual(["Door code", "Wi-Fi"]);
      expect(await run("archived")).toEqual(["Old rules"]);
      const wifi = (await brain.queryNotes({ q: "password" }))[0];
      await brain.updateNote(wifi.id, { pinned: true });
      expect(await run("pinned")).toEqual(["Wi-Fi"]);
    });
    it("saved tabs add, apply and remove", async () => {
      const tab = await brain.addTab({ name: "House admin", tags: ["house"], visibility: "staying_guests" });
      let saved = await brain.listTabs();
      expect(saved.map((s) => s.name)).toContain("House admin");
      expect((await brain.queryNotes(brain.tabQuery(`t${tab.id}`, saved, {}))).map((n) => n.title)).toEqual(["Door code"]);
      expect((await brain.queryNotes(brain.tabQuery(`t${tab.id}`, saved, { q: "nothing-matches-this" }))).length).toBe(0);
      await brain.removeTab(tab.id);
      saved = await brain.listTabs();
      expect(saved.find((s) => s.id === tab.id)).toBeUndefined();
      await expect(brain.addTab({ name: "   " })).rejects.toThrow();
    });
  });

  describe("bulk changes", () => {
    it("adds and removes a tag, changes visibility, archives and restores", async () => {
      const all = await brain.queryNotes({});
      const idsAll = all.map((n) => n.id);
      expect(await brain.bulkUpdate(idsAll, { op: "add_tag", tag: "Bulk Tag" })).toBe(idsAll.length);
      expect((await brain.queryNotes({ tags: ["bulk-tag"] })).length).toBe(idsAll.length);
      expect(await brain.bulkUpdate(idsAll, { op: "add_tag", tag: "bulk-tag" })).toBe(0);
      expect(await brain.bulkUpdate(idsAll, { op: "remove_tag", tag: "bulk-tag" })).toBe(idsAll.length);
      const one = all.find((n) => n.visibility === "admins_only")!;
      await brain.bulkUpdate([one.id], { op: "visibility", visibility: "everyone_signed_in" });
      expect((await brain.getNote(one.id))!.visibility).toBe("everyone_signed_in");
      await brain.bulkUpdate([one.id], { op: "visibility", visibility: "admins_only" });
      await brain.bulkUpdate([one.id], { op: "archive" });
      expect((await brain.getNote(one.id))!.archivedAt).not.toBeNull();
      await brain.bulkUpdate([one.id], { op: "restore" });
      expect((await brain.getNote(one.id))!.archivedAt).toBeNull();
    });
  });

  it("tag counts and tab counts", async () => {
    const tags = await brain.tagCounts();
    expect(tags.find((t) => t.tag === "house")?.n).toBe(2);
    const c = await brain.noteCounts();
    expect(c.archived).toBe(1);
  });
});
