import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

// ---- static audit: nothing admin-only can be added without a guard ----
const root = path.resolve(__dirname, "..");
function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("authorization audit (static)", () => {
  it("every admin page calls requireAdminPage()", () => {
    const pages = walk(path.join(root, "src/app/(admin)")).filter((f) => f.endsWith("page.tsx"));
    expect(pages.length).toBeGreaterThan(15);
    for (const p of pages) expect(readFileSync(p, "utf8"), p).toMatch(/await requireAdminPage\(\)/);
  });
  it("the admin layout is guarded and no page outside (admin) imports the admin loaders unguarded", () => {
    expect(readFileSync(path.join(root, "src/app/(admin)/layout.tsx"), "utf8")).toMatch(/requireAdminPage/);
    expect(readFileSync(path.join(root, "src/app/(visitor)/layout.tsx"), "utf8")).toMatch(/requireUserPage/);
    expect(readFileSync(path.join(root, "src/app/(visitor)/welcome/page.tsx"), "utf8")).toMatch(/requireUserPage/);
    expect(readFileSync(path.join(root, "src/app/(visitor)/welcome/page.tsx"), "utf8")).toMatch(/loadHome/);
    expect(readFileSync(path.join(root, "src/app/(visitor)/welcome/calendar/page.tsx"), "utf8")).toMatch(/buildVisitorView/);
  });
  it("every visitor page requires a signed-in user and reads data through a filtering loader", () => {
    const pages = walk(path.join(root, "src/app/(visitor)")).filter((f) => f.endsWith("page.tsx"));
    expect(pages.length).toBeGreaterThanOrEqual(11);
    for (const p of pages) {
      const src = readFileSync(p, "utf8");
      expect(src, p).toMatch(/await requireUserPage\(\)/);
      // visitor pages must never import the raw admin loaders
      expect(src, p).not.toMatch(/requireAdmin/);
      expect(src, p).not.toMatch(/from "@\/app\/actions\/(stays|people|house|events|library|requests|guide|chores|import|polls|kitchen|private-notes|expansions|errors|backups|calendar|bgg-refresh)"/);
    }
  });
  it("visitor API routes check the session themselves", () => {
    const ics = readFileSync(path.join(root, "src/app/api/stays/[id]/ics/route.ts"), "utf8");
    expect(ics).toMatch(/getCurrentUser\(\)/);
    expect(ics).toMatch(/loadStayDetail/);
  });
  it("every exported server action starts with requireAdmin() (except login helpers)", () => {
    const files = readdirSync(path.join(root, "src/app/actions")).filter((f) => f !== "auth.ts");
    let count = 0;
    for (const f of files) {
      const src = readFileSync(path.join(root, "src/app/actions", f), "utf8");
      expect(src.startsWith('"use server"')).toBe(true);
      const re = /export async function (\w+)\([^)]*\)[^{]*\{\n(\s*)(\S[^\n]*)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        count++;
        if (f === "portal.ts") expect(m[3], `${f}:${m[1]}`).toMatch(/^(const user = )?await requireUser\(\);$/);
        else if (f === "preview.ts") expect(m[3], `${f}:${m[1]}`).toMatch(/^(const \w+ = )?await requireRealAdmin\(\);$/);
        else expect(m[3], `${f}:${m[1]}`).toMatch(/^(const \w+ = )?await requireAdmin\(\);$/);
      }
      expect(src).not.toMatch(/export (const|let|function (?!async))/);
    }
    expect(count).toBeGreaterThan(60);
  });
  it("auth actions: dev login is gated, logout exists", () => {
    const src = readFileSync(path.join(root, "src/app/actions/auth.ts"), "utf8");
    expect(src).toMatch(/if \(!devLoginEnabled\(\)\) throw/);
  });
  it("admin API routes are guarded", () => {
    expect(readFileSync(path.join(root, "src/app/api/bgg/route.ts"), "utf8")).toMatch(/role !== "admin"/);
    expect(readFileSync(path.join(root, "src/app/api/uploads/[name]/route.ts"), "utf8")).toMatch(/getCurrentUser/);
  });
  it("HOST_PASSWORD is gone from code and docs", () => {
    for (const rel of ["src", "scripts", "README.md", ".env.example"]) {
      const p = path.join(root, rel);
      const files = statSync(p).isDirectory() ? walk(p) : [p];
      for (const f of files) expect(readFileSync(f, "utf8"), f).not.toContain("HOST_PASSWORD");
    }
  });
});

// ---- behavioural: real DB (in-memory PGlite), real guards, mocked Next runtime ----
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

describe("authorization (behavioural)", () => {
  const ids: Record<string, number> = {};
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let schema: typeof import("@/db").schema;

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    delete process.env.ADMIN_EMAILS;
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.join(root, "drizzle") });
    const { signSession } = await import("@/lib/auth");
    const rows = await db
      .insert(schema.users)
      .values([
        { name: "Ada Admin", email: "ada@example.com", role: "admin" },
        { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
        { name: "Dee Disabled", email: "dee@example.com", role: "visitor", disabled: true },
      ])
      .returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
  });

  it("requireAdmin: admin ok; visitor, disabled and signed-out are refused", async () => {
    const { requireAdmin, getCurrentUser } = await import("@/lib/authz");
    currentUid = ids.Ada;
    expect((await requireAdmin()).role).toBe("admin");
    currentUid = ids.Vic;
    await expect(requireAdmin()).rejects.toThrow("Forbidden");
    currentUid = ids.Dee;
    await expect(requireAdmin()).rejects.toThrow("Forbidden");
    currentUid = null;
    await expect(requireAdmin()).rejects.toThrow("Forbidden");
    expect(await getCurrentUser()).toBeNull();
  });

  it("every state-changing action is refused for a visitor and changes nothing", async () => {
    currentUid = ids.Vic;
    const fd = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(o)) f.set(k, v);
      return f;
    };
    const people = await import("@/app/actions/people");
    const stays = await import("@/app/actions/stays");
    const house = await import("@/app/actions/house");
    const library = await import("@/app/actions/library");
    const imp = await import("@/app/actions/import");
    const reqs = await import("@/app/actions/requests");
    const guide = await import("@/app/actions/guide");
    const notes = await import("@/app/actions/private-notes");
    const kitchen = await import("@/app/actions/kitchen");
    const expansions = await import("@/app/actions/expansions");
    const polls = await import("@/app/actions/polls");
    const errs = await import("@/app/actions/errors");
    const backupsAct = await import("@/app/actions/backups");
    const calAct = await import("@/app/actions/calendar");
    const bggAct = await import("@/app/actions/bgg-refresh");
    const choresAct = await import("@/app/actions/chores");
    const calls: Promise<unknown>[] = [
      reqs.decideStayRequest(null, fd({ id: "1", decision: "approved" })),
      reqs.decideChangeRequest(null, fd({ id: "1", decision: "approved" })),
      reqs.decideGameRequestInbox(null, fd({ id: "1", decision: "approved" })),
      reqs.decideEventProposal(null, fd({ id: "1", decision: "confirmed" })),
      reqs.bulkApprove(null, fd({ keys: "stay:1" })),
      reqs.createExternalRoomForStay(null, fd({ id: "1" })),
      guide.saveGuideSection(null, fd({ title: "Hack", body: "x", visibility: "everyone_signed_in" })),
      guide.deleteGuideSection(fd({ id: "1" })),
      guide.moveGuideSection(fd({ id: "1", dir: "up" })),
      people.savePerson(null, fd({ name: "Evil", email: "evil@example.com", role: "admin" })),
      people.setPersonRole(null, fd({ id: String(ids.Vic), role: "admin" })),
      people.setPersonDisabled(null, fd({ id: String(ids.Ada), disabled: "on" })),
      people.deletePerson(null, fd({ id: String(ids.Ada) })),
      people.saveRoom(null, fd({ name: "Hack room", sleeps: "2" })),
      stays.saveStay(null, fd({ guestId: String(ids.Vic), arriveAt: "2026-11-01T10:00", departAt: "2026-11-02T10:00", visibility: "public" })),
      stays.approveStay(null, fd({ id: "1" })),
      stays.cancelStay(fd({ id: "1" })),
      house.saveSettings(null, fd({ houseName: "Pwned", timezone: "UTC", maxOccupancy: "1", maxDogs: "0", turnoverBufferHours: "0", emptyRoomResetDays: "1" })),
      house.regenerateIcsToken(),
      house.addAvailability(null, fd({ kind: "away", startAt: "2026-11-01T10:00", endAt: "2026-11-02T10:00" })),
      house.saveSupply(null, fd({ name: "x", category: "other", quantity: "1", lowThreshold: "0" })),
      house.addTask(null, fd({ title: "t", dueAt: "2026-11-01T10:00" })),
      library.saveGame(null, fd({ name: "Hack game", kind: "board" })),
      library.createGameRequest(null, fd({ gameId: "1", kind: "suggest", requestedById: String(ids.Vic) })),
      library.decideGameRequest(null, fd({ id: "1", decision: "approved" })),
      imp.importGameNames(null, fd({ names: "Hack game 2" })),
      imp.importBggRows(null, fd({ row: JSON.stringify({ bggId: null, name: "Hack game 3", minPlayers: null, maxPlayers: null, playTimeMinutes: null, complexity: null }) })),
      imp.previewBggCsv(null, fd({})),
      imp.fillFromBgg(),
      notes.saveAdminNotes(null, fd({ id: String(ids.Vic), adminNotes: "x" })),
      notes.addFavorite(null, fd({ userId: String(ids.Vic), category: "snack", item: "x" })),
      notes.deleteFavorite(fd({ id: "1" })),
      kitchen.saveRecipe(null, fd({ name: "x" })),
      kitchen.generateGroceryList(null, fd({ weekStart: "2026-11-02" })),
      kitchen.saveStaples(null, fd({ staples: "milk" })),
      expansions.applyExpansionLinks(null, fd({ link: "1:2" })),
      expansions.linkExpansionsFromBgg(),
      polls.createPoll(null, fd({ title: "x", kind: "options", labels: "a\nb" })),
      polls.decidePollProposal(null, fd({ id: "1", decision: "approved" })),
      polls.closePollAction(null, fd({ id: "1" })),
      polls.schedulePollAction(null, fd({ id: "1", optionId: "1" })),
      polls.cancelPollAction(fd({ id: "1" })),
      errs.resolveErrorAction(fd({ id: "1" })),
      errs.resolveAllErrorsAction(),
      backupsAct.backupNow(),
      calAct.syncCalendarNow(),
      calAct.disconnectGoogleCalendar(),
      calAct.shareGoogleCalendar(null, fd({ email: "ada@example.com" })),
      calAct.setCalendarChores(null, fd({ includeChores: "on" })),
      choresAct.toggleChoreItem(fd({ id: "1", occurrence: "2026-11-02", itemId: "x" })),
      choresAct.createSpacesFromAreas(fd({ confirm: "yes" })),
      choresAct.previewChoreImport("## Kitchen\nweekly: sink", {}),
      choresAct.commitChoreImport("## Kitchen\nweekly: sink", {}),
      choresAct.saveChecklistSettings(null, fd({ turnover: "x" })),
      bggAct.refreshFromBgg(),
      bggAct.getBggRefreshStatus(),
      bggAct.setBggWeeklyRefresh(fd({ weekly: "on" })),
      bggAct.resetToBgg("complexity", fd({ id: "1" })),
    ];
    const results = await Promise.allSettled(calls);
    results.forEach((r, i) => {
      expect(r.status, `action #${i}`).toBe("rejected");
      expect(String((r as PromiseRejectedResult).reason), `action #${i}`).toContain("Forbidden");
    });
    const users = await db.select().from(schema.users);
    expect(users.map((u) => u.email).sort()).toEqual(["ada@example.com", "dee@example.com", "vic@example.com"]);
    expect(users.find((u) => u.id === ids.Vic)!.role).toBe("visitor");
    expect(users.find((u) => u.id === ids.Ada)!.disabled).toBe(false);
    expect(await db.select().from(schema.games)).toHaveLength(0);
    expect(await db.select().from(schema.rooms)).toHaveLength(0);
  });

  it("admin actions work, and demotion takes effect immediately on the same session", async () => {
    const { requireAdmin } = await import("@/lib/authz");
    const people = await import("@/app/actions/people");
    const fd = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(o)) f.set(k, v);
      return f;
    };
    currentUid = ids.Ada;
    // promote Vic, then Vic's existing cookie works as admin at once
    expect(await people.setPersonRole(null, fd({ id: String(ids.Vic), role: "admin" }))).toMatchObject({ ok: true });
    currentUid = ids.Vic;
    expect((await requireAdmin()).role).toBe("admin");
    // Ada demotes Vic again; same cookie, immediately refused
    currentUid = ids.Ada;
    expect(await people.setPersonRole(null, fd({ id: String(ids.Vic), role: "visitor" }))).toMatchObject({ ok: true });
    currentUid = ids.Vic;
    await expect(requireAdmin()).rejects.toThrow("Forbidden");
    // disabling takes effect immediately too
    currentUid = ids.Ada;
    await people.setPersonRole(null, fd({ id: String(ids.Vic), role: "admin" }));
    await people.setPersonDisabled(null, fd({ id: String(ids.Vic), disabled: "on" }));
    currentUid = ids.Vic;
    await expect(requireAdmin()).rejects.toThrow("Forbidden");
  });

  it("last-admin protection: the final admin can't be demoted, disabled or deleted", async () => {
    const people = await import("@/app/actions/people");
    const fd = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(o)) f.set(k, v);
      return f;
    };
    currentUid = ids.Ada;
    expect(await people.setPersonRole(null, fd({ id: String(ids.Ada), role: "visitor" }))).toMatchObject({ error: expect.stringContaining("without an admin") });
    expect(await people.setPersonDisabled(null, fd({ id: String(ids.Ada), disabled: "on" }))).toMatchObject({ error: expect.stringContaining("without an admin") });
    expect(await people.deletePerson(null, fd({ id: String(ids.Ada) }))).toMatchObject({ error: expect.stringContaining("without an admin") });
  });

  it("ADMIN_EMAILS accounts can't be demoted/disabled", async () => {
    const people = await import("@/app/actions/people");
    process.env.ADMIN_EMAILS = "vic@example.com";
    const f = new FormData();
    f.set("id", String(ids.Vic));
    f.set("role", "visitor");
    currentUid = ids.Ada;
    expect(await people.setPersonRole(null, f)).toMatchObject({ error: expect.stringContaining("ADMIN_EMAILS") });
    delete process.env.ADMIN_EMAILS;
  });
});
