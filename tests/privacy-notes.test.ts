import fs from "node:fs";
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

const DAY = 86400_000;
const TZ = "America/New_York";
const SENT = {
  adminNotes: "SENTINEL-ADMIN-NOTES-6a1",
  userNotes: "SENTINEL-USER-NOTES-2b9",
  favItem: "SENTINEL-FAV-ITEM-77x",
  favNote: "SENTINEL-FAV-NOTE-31q",
};
const ALL = Object.values(SENT);

describe("admin-only guest notes and favorites never reach a visitor", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const sent: { to: string; subject: string; text: string }[] = [];
  let stayId = 0;
  const asUser = (n: string | null) => {
    currentUid = n ? ids[n] : null;
  };
  const viewer = (n: string) => ({ id: ids[n], role: (n === "Ada" ? "admin" : "visitor") as "admin" | "visitor", name: n });
  const iso = (n: number) => new Date(Date.now() + n * DAY);

  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    process.env.SESSION_SECRET = "test-secret-test-secret-123456";
    process.env.CRON_SECRET = "cron-secret-for-tests";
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
        { name: "Vic Visitor", email: "vic@example.com", role: "visitor", notes: SENT.userNotes },
        { name: "Pia Partner", email: "pia@example.com", role: "visitor" },
        { name: "Zed Zero", email: "zed@example.com", role: "visitor" },
      ])
      .returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    const { eq } = await import("drizzle-orm");
    await db.update(schema.users).set({ partnerUserId: ids.Pia }).where(eq(schema.users.id, ids.Vic));
    await db.update(schema.users).set({ partnerUserId: ids.Vic }).where(eq(schema.users.id, ids.Pia));
    const [room] = await db.insert(schema.rooms).values({ name: "Library Loft", sleeps: 2, kind: "house" }).returning();
    const [st] = await db.insert(schema.stays).values({ guestId: ids.Vic, partnerGuestId: ids.Pia, roomId: room.id, arriveAt: iso(2), departAt: iso(4), status: "approved" }).returning();
    stayId = st.id;
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async (m) => {
      sent.push(m);
    });
  });

  it("only admins can write notes and favorites", async () => {
    const pn = await import("@/app/actions/private-notes");
    asUser("Vic");
    await expect(pn.saveAdminNotes(null, fd({ id: String(ids.Vic), adminNotes: "x" }))).rejects.toThrow("Forbidden");
    await expect(pn.addFavorite(null, fd({ userId: String(ids.Vic), category: "snack", item: "x" }))).rejects.toThrow("Forbidden");
    asUser(null);
    await expect(pn.deleteFavorite(fd({ id: "1" }))).rejects.toThrow("Forbidden");
    asUser("Ada");
    expect(await pn.saveAdminNotes(null, fd({ id: String(ids.Vic), adminNotes: SENT.adminNotes }))).toMatchObject({ ok: true });
    expect(await pn.addFavorite(null, fd({ userId: String(ids.Vic), category: "snack", item: SENT.favItem, notes: SENT.favNote }))).toMatchObject({ ok: true });
    expect(await pn.addFavorite(null, fd({ userId: String(ids.Pia), category: "drink", item: "LaCroix", notes: "lime" }))).toMatchObject({ ok: true });
    expect(await pn.addFavorite(null, fd({ userId: String(ids.Vic), category: "bogus", item: "x" }))).toMatchObject({ error: expect.any(String) });
  });

  it("admins can read them (so the test is not vacuous)", async () => {
    const { loadFavorites, likesLines } = await import("@/lib/favorites-data");
    const map = await loadFavorites([ids.Vic]);
    expect(JSON.stringify([...map.entries()])).toContain(SENT.favItem);
    expect(typeof likesLines).toBe("function");
  });

  async function everythingFor(n: string): Promise<string> {
    const pd = await import("@/lib/portal-data");
    const { loadPalaceInput, monthRange } = await import("@/lib/palace-data");
    const { buildVisitorView } = await import("@/lib/visitor");
    const v = viewer(n);
    const now = new Date();
    const month = new Date(now.getTime() + 3 * DAY).toISOString().slice(0, 7);
    const { input, games } = await loadPalaceInput(monthRange(month, TZ));
    const parts = [
      await pd.loadHome(v, now),
      await pd.loadMyStays(v, now),
      await pd.loadStayDetail(v, stayId, now),
      await pd.loadGuide(v, now),
      await pd.loadGuestEvents(v, now, 200),
      await pd.loadGuestLibrary(v, now),
      await pd.loadGuestAvailability(v, month),
      await pd.loadNotifications(v),
      await pd.loadProfile(v),
      await pd.loadRequestForm(v, now),
      buildVisitorView({ ...input, games }),
    ];
    return JSON.stringify(parts);
  }

  it("no visitor loader returns notes or favorites, for the person themself, their partner or a bystander", async () => {
    for (const who of ["Vic", "Pia", "Zed"]) {
      const json = await everythingFor(who);
      for (const s of ALL) expect(json, `${who} sees ${s}`).not.toContain(s);
      expect(json).not.toMatch(/adminNotes|admin_notes|guestFavorites|"favorites"/);
    }
  });

  it("the visitor profile page and loader never include notes (own data included)", async () => {
    const { loadProfile } = await import("@/lib/portal-data");
    const prof = await loadProfile(viewer("Vic"));
    expect(JSON.stringify(prof)).not.toMatch(/SENTINEL|adminNotes/);
    const page = fs.readFileSync(path.resolve(__dirname, "..", "src/app/(visitor)/profile/page.tsx"), "utf8");
    expect(page).not.toMatch(/adminNotes|guestFavorites|favorites-data|PrivateNotes/);
  });

  it("comments, notifications and emails never carry them", async () => {
    const portal = await import("@/app/actions/portal");
    asUser("Vic");
    expect(await portal.addComment(null, fd({ subjectType: "stay", subjectId: String(stayId), body: "See you soon" }))).toMatchObject({ ok: true });
    asUser("Ada");
    expect(await portal.addComment(null, fd({ subjectType: "stay", subjectId: String(stayId), body: "Welcome" }))).toMatchObject({ ok: true });
    const route = await import("@/app/api/cron/daily/route");
    await route.GET(new Request("http://x/api/cron/daily", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
    const notes = await db.select().from(schema.notifications);
    const comments = await db.select().from(schema.requestComments);
    const blob = JSON.stringify([notes, comments, sent]);
    for (const s of ALL) expect(blob).not.toContain(s);
    expect(sent.length + notes.length).toBeGreaterThan(0);
  });

  it("personal ICS feeds and the host ICS feed never include them", async () => {
    const { loadProfile } = await import("@/lib/portal-data");
    const me = await import("@/app/api/calendar/me/[token]/route");
    const host = await import("@/app/api/calendar/[token]/route");
    const { ensureSettings } = await import("@/lib/data");
    for (const who of ["Vic", "Pia"]) {
      const tok = (await loadProfile(viewer(who)))!.user.calendarToken!;
      const ics = await (await me.GET(new Request("http://x"), { params: Promise.resolve({ token: tok }) })).text();
      expect(ics).toContain("BEGIN:VCALENDAR");
      for (const s of ALL) expect(ics).not.toContain(s);
    }
    const s = await ensureSettings();
    const ics = await (await host.GET(new Request("http://x"), { params: Promise.resolve({ token: s.icsToken }) })).text();
    expect(ics).toContain("BEGIN:VCALENDAR");
    for (const x of ALL) expect(ics).not.toContain(x);
  });

  it("static audit: only admin-guarded modules mention guestFavorites / adminNotes / favorites-data", () => {
    const root = path.resolve(__dirname, "..", "src");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && /guestFavorites|adminNotes|favorites-data|loadFavorites|PrivateNotes|kitchen-data/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).replace(/\\/g, "/"));
      }
    };
    walk(root);
    const allowed = new Set([
      "db/schema.ts", "lib/favorites-data.ts", "lib/kitchen-data.ts", "lib/groceries.ts",
      "components/PrivateNotes.tsx", "app/actions/private-notes.ts", "app/actions/kitchen.ts",
      "lib/mcp/reads.ts", "lib/mcp/writes.ts", // MCP tools run only for a valid admin bearer token (re-checked on every request)
    ]);
    const adminPage = /^app\/\(admin\)\//;
    for (const h of hits) expect(allowed.has(h) || adminPage.test(h), `${h} is not allowed to read favorites/notes`).toBe(true);
    // every admin page that mentions them must be guarded
    for (const h of hits.filter((x) => adminPage.test(x) && x.endsWith("page.tsx"))) {
      expect(fs.readFileSync(path.join(root, h), "utf8"), h).toMatch(/requireAdminPage\(\)/);
    }
    // visitor pages, portal-data and visitor.ts never import them
    for (const f of ["lib/portal-data.ts", "lib/visitor.ts", "lib/threads.ts", "lib/notify.ts", "lib/email.ts"]) {
      expect(fs.readFileSync(path.join(root, f), "utf8"), f).not.toMatch(/guestFavorites|adminNotes|favorites-data|users\.notes|\.notes\b.*users/);
    }
    // the admin-only data module itself is guarded by being imported only from admin code
    const importers = hits.filter((h) => /favorites-data/.test(fs.readFileSync(path.join(root, h), "utf8")) && h !== "lib/favorites-data.ts");
    for (const h of importers) expect(allowed.has(h) || adminPage.test(h), h).toBe(true);
  });
});
