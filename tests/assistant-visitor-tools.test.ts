import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { NOW, bootDb, seedHouse } from "./assistant-setup";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("the visitor toolset: same checks as the visitor UI, nothing from the admin side", () => {
  let db: Awaited<ReturnType<typeof bootDb>>["db"];
  let schema: Awaited<ReturnType<typeof bootDb>>["schema"];
  let h: Awaited<ReturnType<typeof seedHouse>>;
  let tools: typeof import("@/lib/assistant/visitor-tools");
  let registry: typeof import("@/lib/assistant/registry");
  let mcp: typeof import("@/lib/mcp/server");
  const ctxFor = (userId: number, name = "x") => ({ userId, userName: name, tz: "America/New_York", now: NOW });
  const run = async (name: string, who: number, args: Record<string, unknown> = {}) => {
    const def = tools.visitorTools.find((t) => t.name === name)!;
    expect(def, name).toBeTruthy();
    const parsed = (await import("zod")).z.object(def.input).parse(args);
    return JSON.parse(JSON.stringify(await def.run(parsed, ctxFor(who)))) as Any;
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    ({ db, schema } = await bootDb());
    h = await seedHouse(db, schema);
    tools = await import("@/lib/assistant/visitor-tools");
    registry = await import("@/lib/assistant/registry");
    mcp = await import("@/lib/mcp/server");
  }, 60000);

  it("is exactly the visitor toolset, with reads and writes flagged", () => {
    expect(tools.visitorTools.map((t) => t.name).sort()).toEqual(["availability", "find_games", "my_points", "my_stays", "request_game", "request_stay", "rsvp", "search_knowledge", "upcoming_events"]);
    expect(tools.visitorTools.filter((t) => t.write).map((t) => t.name).sort()).toEqual(["request_game", "request_stay", "rsvp"]);
    for (const t of tools.visitorTools) {
      expect(t.annotations.readOnlyHint).toBe(!t.write);
      expect(t.description.length).toBeGreaterThan(30);
    }
  });

  it("contains none of the admin (connector) tool names, and no grocery or favorites tools", () => {
    const adminNames = new Set(mcp.ALL_TOOLS.map((t) => t.name));
    expect(adminNames.size).toBeGreaterThan(25);
    for (const t of tools.visitorTools) expect(adminNames.has(t.name), t.name).toBe(false);
    expect(registry.toolsFor("visitor").map((t) => t.name).filter((n) => /grocer|favorite|chore|people|stay$|create_|note|point/.test(n) && n !== "my_points" && n !== "request_stay")).toEqual([]);
    // the admin registry is every connector tool plus search_knowledge
    const admin = registry.toolsFor("admin").map((t) => t.name);
    for (const n of adminNames) expect(admin).toContain(n);
    expect(admin).toContain("search_knowledge");
    expect(admin).toEqual(expect.arrayContaining(["search_notes", "get_note", "add_note"]));
    // and a visitor registry never holds an admin function
    const visitorFns = new Set<unknown>(registry.toolsFor("visitor").map((t) => t.run));
    for (const t of mcp.ALL_TOOLS) expect(visitorFns.has(t.run)).toBe(false);
  });

  it("visitor tool source never imports the admin loaders, MCP read/write tools or admin-only data", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../src/lib/assistant/visitor-tools.ts"), "utf8");
    const imports = [...src.matchAll(/^import (?!type)[^\n]*from "([^"]+)"/gm)].map((m) => m[1]);
    for (const bad of ["@/lib/mcp/reads", "@/lib/mcp/writes", "@/lib/mcp/server", "@/lib/favorites-data", "@/lib/kitchen-data", "@/lib/chores-data", "@/lib/inbox", "@/lib/authz"]) expect(imports).not.toContain(bad);
    expect(src).not.toMatch(/guestFavorites|adminNotes|requireAdmin|loadHouse\(\)/);
  });

  it("every tool schema converts to JSON schema for the model", () => {
    for (const t of [...registry.toolsFor("visitor"), ...registry.toolsFor("admin")]) {
      const [m] = registry.toModelTools([t]);
      expect(m.input_schema.type).toBe("object");
      expect(JSON.stringify(m.input_schema)).not.toContain("9007199254740991");
    }
    const all = registry.toModelTools(registry.toolsFor("visitor"));
    expect(all[all.length - 1].cache_control).toEqual({ type: "ephemeral" });
  });

  it("every tool refuses a disabled or unknown account", async () => {
    const [gone] = await db.insert(schema.users).values({ name: "Gone Guest", email: "gone@example.com", role: "visitor", disabled: true }).returning();
    const args: Record<string, Record<string, unknown>> = { availability: { from: "2026-12-01", to: "2026-12-03" }, rsvp: { eventId: 1, occurrence: "x", answer: "yes" }, request_game: { gameId: 1, kind: "suggest" }, request_stay: { arriveAt: "2026-12-12", departAt: "2026-12-14" }, search_knowledge: { query: "wifi" } };
    for (const t of tools.visitorTools) {
      const parsed = (await import("zod")).z.object(t.input).parse(args[t.name] ?? {});
      await expect(t.run(parsed, ctxFor(gone.id)), t.name).rejects.toThrow(/can't use the house assistant/);
      await expect(t.run(parsed, ctxFor(999999)), t.name).rejects.toThrow(/can't use the house assistant/);
    }
  });

  describe("reads show no more than the visitor UI", () => {
    it("my_stays: only the person's own stays", async () => {
      const bo = await run("my_stays", h.id.Bo);
      expect(bo.upcoming).toHaveLength(1);
      expect(bo.upcoming[0]).toMatchObject({ status: "approved", place: "The Den" });
      const dee = await run("my_stays", h.id.Dee);
      expect(JSON.stringify(dee)).not.toContain("Bo");
      expect(dee.upcoming).toHaveLength(0);
      expect(dee.pendingRequests).toHaveLength(1);
      expect(dee.pendingRequests[0]).toMatchObject({ status: "requested" });
      const cy = await run("my_stays", h.id.Cy);
      expect(cy.upcoming).toHaveLength(1);
    });
    it("availability: day statuses and first names of PUBLIC stays only; never a private stay or a last name", async () => {
      const r = await run("availability", h.id.Dee, { from: "2026-11-25", to: "2026-12-08" });
      const text = JSON.stringify(r);
      expect(r.days.length).toBeGreaterThan(10);
      expect(text).not.toMatch(/Cy|Visitor|Secret St|room|Den/); // a private stay, last names, an external address, room names
      const wed = r.days.find((d: Any) => d.day === "2026-11-26");
      expect(wed.otherGuestsStaying).toEqual(["Bo", "Eve"]);
      for (const d of r.days) expect(["open", "limited", "full", "hosts_away", "not_hosting"]).toContain(d.status);
      await expect(run("availability", h.id.Dee, { from: "2026-01-01", to: "2026-12-01" })).rejects.toThrow(/62 days/);
    });
    it("upcoming_events: public confirmed events only, with the person's own RSVP", async () => {
      const r = await run("upcoming_events", h.id.Dee, {});
      expect(r.events.map((e: Any) => e.title)).toEqual(["Game night"]);
      expect(JSON.stringify(r)).not.toMatch(/Secret surprise|Admins only/);
      expect(r.events[0].myRsvp).toBe("none");
    });
    it("find_games: the shelf as guests see it, without locations or condition notes", async () => {
      const r = await run("find_games", h.id.Dee, { players: 6 });
      expect(r.games.map((g: Any) => g.name)).toEqual(["Codenames"]);
      const all = await run("find_games", h.id.Dee, {});
      expect(JSON.stringify(all)).not.toMatch(/SECRET/);
      expect(all.count).toBe(2);
    });
    it("search_knowledge: the shared rule, per person", async () => {
      const staying = JSON.stringify(await run("search_knowledge", h.id.Bo, { query: "door code" }));
      expect(staying).toContain("4821");
      expect(JSON.stringify(await run("search_knowledge", h.id.Dee, { query: "door code" }))).not.toContain("4821");
      expect(JSON.stringify(await run("search_knowledge", h.id.Eve, { query: "door code" }))).not.toContain("4821"); // external stay does not count
      for (const who of [h.id.Bo, h.id.Dee]) {
        const t = JSON.stringify([(await run("search_knowledge", who, { query: "linens closet" })).results, (await run("search_knowledge", who, { query: "cake Prantl surprise" })).results]);
        expect(t).not.toMatch(/HOST-ONLY|SECRET-NOTE|Prantl/);
      }
      expect(JSON.stringify(await run("search_knowledge", h.id.Dee, { query: "propane grill" }))).toContain("Propane tank");
    });
    it("an admin account using the visitor tools still gets only visitor-level knowledge", async () => {
      const t = JSON.stringify((await run("search_knowledge", h.id.Ada, { query: "linens closet cake surprise" })).results);
      expect(t).not.toMatch(/HOST-ONLY|SECRET-NOTE/);
    });
    it("my_points: only for people taking part, and only their own", async () => {
      expect((await run("my_points", h.id.Dee)).takingPart).toBe(false);
      const { eq } = await import("drizzle-orm");
      await db.update(schema.users).set({ gppEnabled: true }).where(eq(schema.users.id, h.id.Bo));
      await db.insert(schema.gppLedger).values({ userId: h.id.Bo, delta: 40, kind: "earn", sourceType: "chore_completion", sourceId: 1 });
      expect(await run("my_points", h.id.Bo)).toMatchObject({ takingPart: true, balance: 40 });
      expect((await run("my_points", h.id.Dee)).takingPart).toBe(false);
    });
  });

  describe("writes go through the same domain functions, limits and notifications as the UI", () => {
    it("request_stay creates a REQUESTED stay for the caller, notifies the admins and returns heads-ups", async () => {
      const r = await run("request_stay", h.id.Dee, { arriveAt: "2026-12-12T15:00", departAt: "2026-12-14T11:00", notes: "Excited!", extraGuestNames: ["Pat"] });
      expect(r).toMatchObject({ requested: true, status: "requested", people: 2 });
      const stay = (await db.select().from(schema.stays).where((await import("drizzle-orm")).eq(schema.stays.id, r.stayId)))[0];
      expect(stay).toMatchObject({ status: "requested", source: "guest", guestId: h.id.Dee, roomId: null, guestNotes: "Excited!" });
      const guests = await db.select().from(schema.stayGuests).where((await import("drizzle-orm")).eq(schema.stayGuests.stayId, stay.id));
      expect(guests.map((g) => g.guestName ?? g.userId).sort()).toEqual([h.id.Dee, "Pat"].sort());
      const notes = await db.select().from(schema.notifications).where((await import("drizzle-orm")).eq(schema.notifications.userId, h.id.Ada));
      expect(notes.some((n) => /Dee requested a stay/.test(n.title) && n.href === `/requests?id=stay-${stay.id}`)).toBe(true);
      const acts = await db.select().from(schema.userActions).where((await import("drizzle-orm")).eq(schema.userActions.userId, h.id.Dee));
      expect(acts.some((a) => a.kind === "stay_request")).toBe(true);
    });
    it("request_stay validates like the form: order of dates, max nights, partner", async () => {
      await expect(run("request_stay", h.id.Dee, { arriveAt: "2026-12-14", departAt: "2026-12-12" })).rejects.toThrow();
      await expect(run("request_stay", h.id.Dee, { arriveAt: "2026-12-12", departAt: "2027-03-12" })).rejects.toThrow();
      await expect(run("request_stay", h.id.Dee, { arriveAt: "2026-12-12", departAt: "2026-12-13", withPartner: true })).rejects.toThrow(/partner/i);
      await expect(run("request_stay", h.id.Dee, { arriveAt: "2024-01-01", departAt: "2024-01-03" })).rejects.toThrow();
      await expect(run("request_stay", h.id.Dee, { arriveAt: "not a date", departAt: "2026-12-13" })).rejects.toThrow();
      const ok = await run("request_stay", h.id.Bo, { arriveAt: "2026-12-20", departAt: "2026-12-21", withPartner: true });
      expect(ok.people).toBe(2);
    });
    it("the daily create limit applies (20/day), then a friendly refusal", async () => {
      const { MAX_CREATES_PER_DAY } = await import("@/lib/ratelimit");
      let refused = "";
      for (let i = 0; i < MAX_CREATES_PER_DAY + 2 && !refused; i++) {
        try { await run("request_stay", h.id.Eve, { arriveAt: "2026-12-20", departAt: "2026-12-21" }); } catch (e) { refused = (e as Error).message; }
      }
      expect(refused).toMatch(/lot of requests/);
    });
    it("rsvp: only open public occurrences; never someone else's answer", async () => {
      const ev = (await run("upcoming_events", h.id.Dee, {})).events[0];
      expect(await run("rsvp", h.id.Dee, { eventId: ev.eventId, occurrence: ev.occurrence, answer: "yes" })).toMatchObject({ saved: true, answer: "yes" });
      await run("rsvp", h.id.Bo, { eventId: ev.eventId, occurrence: ev.occurrence, answer: "maybe" });
      const rows = await db.select().from(schema.eventRsvps);
      expect(rows.map((r) => [r.userId, r.rsvp]).sort()).toEqual([[h.id.Bo, "maybe"], [h.id.Dee, "yes"]].sort());
      expect((await run("upcoming_events", h.id.Dee, {})).events[0]).toMatchObject({ myRsvp: "yes", going: ["You"] });
      await run("rsvp", h.id.Dee, { eventId: ev.eventId, occurrence: ev.occurrence, answer: "clear" });
      expect((await db.select().from(schema.eventRsvps)).length).toBe(1);
      const priv = h.events[1];
      await expect(run("rsvp", h.id.Dee, { eventId: priv.id, occurrence: priv.startAt.toISOString(), answer: "yes" })).rejects.toThrow(/isn't open/);
      await expect(run("rsvp", h.id.Dee, { eventId: ev.eventId, occurrence: "2020-01-01T00:00:00.000Z", answer: "yes" })).rejects.toThrow(/isn't open/);
    });
    it("request_game: suggestion or dated reservation; own stays only; the hosts are notified", async () => {
      const g = h.games[0];
      expect(await run("request_game", h.id.Dee, { gameId: g.id, kind: "suggest" })).toMatchObject({ requested: true });
      await expect(run("request_game", h.id.Dee, { gameId: g.id, kind: "reserve" })).rejects.toThrow(/date/i);
      await expect(run("request_game", h.id.Dee, { gameId: g.id, kind: "reserve", forDate: "2026-12-05", stayId: h.stays[0].id })).rejects.toThrow(/isn't one of your stays/);
      expect(await run("request_game", h.id.Bo, { gameId: g.id, kind: "reserve", forDate: "2026-11-27", stayId: h.stays[0].id })).toMatchObject({ requested: true, kind: "reserve" });
      await expect(run("request_game", h.id.Dee, { gameId: 424242, kind: "suggest" })).rejects.toThrow(/not found/i);
      const reqs = await db.select().from(schema.gameRequests);
      expect(reqs.every((r) => r.status === "pending")).toBe(true);
      expect(reqs.find((r) => r.requestedById === h.id.Bo)).toMatchObject({ kind: "reserve", forDate: "2026-11-27", stayId: h.stays[0].id });
      const notes = await db.select().from(schema.notifications).where((await import("drizzle-orm")).eq(schema.notifications.userId, h.id.Ada));
      expect(notes.some((n) => /wants to reserve Wingspan/.test(n.title))).toBe(true);
    });
  });
});
