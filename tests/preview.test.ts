import { readdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

const jar: Record<string, string> = {};
const writes: { set: string[]; del: string[] } = { set: [], del: [] };
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar[name] != null ? { name, value: jar[name] } : undefined),
    set: (name: string, value: string) => { jar[name] = value; writes.set.push(name); },
    delete: (name: string) => { delete jar[name]; writes.del.push(name); },
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));

const fd = (o: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};

describe("Preview as… (read-only admin preview of the guest portal)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const tokens: Record<string, string> = {};
  const signIn = (who: string | null) => { if (who) jar.gp_session = tokens[who]; else delete jar.gp_session; delete jar.gp_preview; };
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
      { name: "Bo Admin", email: "bo@example.com", role: "admin" },
      { name: "Alex Visitor", email: "alex@example.com", role: "visitor" },
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor" },
      { name: "Gone Visitor", email: "gone@example.com", role: "visitor", disabled: true },
    ]).returning();
    for (const r of rows) { ids[r.name.split(" ")[0]] = r.id; tokens[r.name.split(" ")[0]] = await signSession(r.id); }
  });

  it("tokens cannot be swapped: a session token is not a preview and a preview is not a session", async () => {
    const { signPreview, verifyPreview, verifySession, signSession } = await import("@/lib/auth");
    const pv = await signPreview(1, 2);
    expect(await verifyPreview(pv)).toEqual({ as: 1, pv: 2 });
    expect(await verifySession(pv)).toBeNull();
    expect(await verifyPreview(await signSession(1))).toBeNull();
    expect(await verifyPreview(pv.slice(0, -3) + "abc")).toBeNull();
    expect(await verifyPreview("garbage")).toBeNull();
    expect(await verifyPreview(undefined)).toBeNull();
    const { SignJWT } = await import("jose");
    const forged = await new SignJWT({ typ: "preview", as: 1, pv: 2 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("30m").sign(new TextEncoder().encode("another-secret-another-secret"));
    expect(await verifyPreview(forged)).toBeNull();
    const expired = await new SignJWT({ typ: "preview", as: 1, pv: 2 }).setProtectedHeader({ alg: "HS256" }).setExpirationTime(Math.floor(Date.now() / 1000) - 10).sign(new TextEncoder().encode(process.env.SESSION_SECRET!));
    expect(await verifyPreview(expired)).toBeNull();
  });

  it("only a real admin can start one; visitors are refused and nothing is logged", async () => {
    const { startPreview } = await import("@/app/actions/preview");
    signIn("Alex");
    await expect(startPreview(fd({ userId: String(ids.Vic) }))).rejects.toThrow("Forbidden");
    signIn(null);
    await expect(startPreview(fd({ userId: String(ids.Vic) }))).rejects.toThrow("Forbidden");
    expect(await db.select().from(schema.previewLog)).toHaveLength(0);
    expect(jar.gp_preview).toBeUndefined();
  });

  it("an admin starts a preview: cookie set, audit row written, and the portal viewer is the target with the VISITOR role", async () => {
    const { startPreview } = await import("@/app/actions/preview");
    const authz = await import("@/lib/authz");
    signIn("Ada");
    await expect(startPreview(fd({ userId: String(ids.Alex) }))).rejects.toThrow("NEXT_REDIRECT:/welcome");
    expect(jar.gp_preview).toBeTruthy();
    const log = await db.select().from(schema.previewLog);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ adminId: ids.Ada, targetUserId: ids.Alex });
    const { cache } = await import("react");
    void cache;
    expect((await authz.getPreview())?.id).toBe(ids.Alex);
    const viewer = await authz.requireUserPage();
    expect(viewer).toMatchObject({ id: ids.Alex, role: "visitor" });
    // the real session is untouched, and admin pages still see the real admin
    expect((await authz.getCurrentUser())?.id).toBe(ids.Ada);
    expect((await authz.requireAdminPage()).id).toBe(ids.Ada);
  });

  it("cannot preview yourself, a disabled person, or a missing person", async () => {
    const { startPreview } = await import("@/app/actions/preview");
    for (const target of [ids.Ada, ids.Gone, 99999]) {
      signIn("Ada");
      await expect(startPreview(fd({ userId: String(target) }))).rejects.toThrow("NEXT_REDIRECT:/welcome");
      expect(jar.gp_preview).toBeUndefined();
    }
  });

  it("a preview cookie is ignored for non-admins, other admins, tampered or targeting a now-disabled person", async () => {
    const { signPreview } = await import("@/lib/auth");
    const authz = await import("@/lib/authz");
    // a visitor holding a validly signed token that names themselves as the "admin"
    signIn("Alex");
    jar.gp_preview = await signPreview(ids.Alex, ids.Vic);
    expect(await authz.getPreview()).toBeNull();
    expect((await authz.requireUserPage()).id).toBe(ids.Alex);
    // a token minted for Ada, carried by Bo
    signIn("Bo");
    jar.gp_preview = await signPreview(ids.Ada, ids.Vic);
    expect(await authz.getPreview()).toBeNull();
    // garbage
    signIn("Ada");
    jar.gp_preview = "not-a-token";
    expect(await authz.getPreview()).toBeNull();
    // target disabled after the fact
    jar.gp_preview = await signPreview(ids.Ada, ids.Gone);
    expect(await authz.getPreview()).toBeNull();
  });

  it("requireAdmin and requireUser refuse during a preview with a clear message; requireRealAdmin still works", async () => {
    const { signPreview } = await import("@/lib/auth");
    const authz = await import("@/lib/authz");
    signIn("Ada");
    jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    await expect(authz.requireAdmin()).rejects.toThrow("Previewing as Alex Visitor — actions are disabled");
    await expect(authz.requireUser()).rejects.toThrow("Previewing as Alex Visitor — actions are disabled");
    expect((await authz.requireRealAdmin()).id).toBe(ids.Ada);
    // without the cookie everything is normal
    delete jar.gp_preview;
    expect((await authz.requireAdmin()).id).toBe(ids.Ada);
  });

  it("EVERY exported server action refuses while previewing (except exit/log out)", async () => {
    const { signPreview } = await import("@/lib/auth");
    signIn("Ada");
    jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    const dir = path.resolve(__dirname, "..", "src/app/actions");
    let n = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && x !== "auth.ts" && x !== "preview.ts")) {
      const mod = (await import(`@/app/actions/${f.replace(/\.ts$/, "")}`)) as Record<string, (...a: unknown[]) => Promise<unknown>>;
      for (const [name, fn] of Object.entries(mod)) {
        if (typeof fn !== "function") continue;
        n++;
        await expect(fn(fn.length >= 2 ? null : fd(), fd()), `${f}:${name}`).rejects.toThrow(/Previewing as Alex Visitor — actions are disabled/);
      }
    }
    expect(n).toBeGreaterThan(60);
    // nothing was written: still no chores, stays or people changes
    expect(await db.select().from(schema.stays)).toHaveLength(0);
    expect(await db.select().from(schema.chores)).toHaveLength(0);
  });

  it("exiting clears the cookie; logging out clears both cookies", async () => {
    const { signPreview } = await import("@/lib/auth");
    const { stopPreview } = await import("@/app/actions/preview");
    const { logout } = await import("@/app/actions/auth");
    signIn("Ada");
    jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    await expect(stopPreview()).rejects.toThrow("NEXT_REDIRECT:/");
    expect(jar.gp_preview).toBeUndefined();
    jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    await expect(logout()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(jar.gp_session).toBeUndefined();
    expect(jar.gp_preview).toBeUndefined();
  });

  it("the portal always shows an admin the VISITOR experience (their own data, no admin-wide view)", async () => {
    const authz = await import("@/lib/authz");
    signIn("Ada");
    expect(await authz.requireUserPage()).toMatchObject({ id: ids.Ada, role: "visitor" });
  });

  it("the previewed person's private stay is visible in their view and not in another person's", async () => {
    const authz = await import("@/lib/authz");
    const { signPreview } = await import("@/lib/auth");
    const { loadMyStays } = await import("@/lib/portal-data");
    const [room] = await db.insert(schema.rooms).values({ name: "SentinelRoomBlue", kind: "house", sleeps: 2 }).returning();
    await db.insert(schema.stays).values({ guestId: ids.Alex, roomId: room.id, arriveAt: new Date(Date.now() + 5 * 864e5), departAt: new Date(Date.now() + 7 * 864e5), status: "approved", visibility: "private", source: "host" });
    signIn("Ada");
    jar.gp_preview = await signPreview(ids.Ada, ids.Alex);
    const v = await authz.requireUserPage();
    const alex = await loadMyStays({ id: v.id, role: v.role, name: v.name }, new Date());
    expect(JSON.stringify(alex)).toContain("SentinelRoomBlue");
    delete jar.gp_preview;
    const own = await authz.requireUserPage();
    expect(JSON.stringify(await loadMyStays({ id: own.id, role: own.role, name: own.name }, new Date()))).not.toContain("SentinelRoomBlue");
    signIn("Vic");
    const vic = await authz.requireUserPage();
    expect(JSON.stringify(await loadMyStays({ id: vic.id, role: vic.role, name: vic.name }, new Date()))).not.toContain("SentinelRoomBlue");
  });
});
