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

const input = { code: "c", state: "s", expectedState: "s", codeVerifier: "v" };

describe("open sign-up against the database", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let deps: import("@/lib/oauth").SignInDeps;
  let claims: import("@/lib/oauth").GoogleClaims = {};
  const sent: { to: string; subject: string }[] = [];
  const ids: Record<string, number> = {};
  const setMode = async (mode: string, joinCode: string | null = null) => {
    await db.update(schema.settings).set({ signupMode: mode, joinCode });
  };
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
      { name: "Bo Admin", email: "bo@example.com", role: "admin", notifyPrefs: { members: false } },
      { name: "Pat Paused", email: "pat@example.com", role: "visitor", disabled: true },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    await db.insert(schema.settings).values({ icsToken: "tok" });
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async (m) => { sent.push(m); });
    const { realSignInDeps } = await import("@/lib/oauth-db");
    deps = { ...realSignInDeps(), exchangeCode: async () => claims };
  }, 60000);

  const signIn = async (joinCode: string | null = null) => (await import("@/lib/oauth")).completeSignIn({ ...input, joinCode }, deps);

  it("defaults to invite_only: an unknown email is refused and nothing is created", async () => {
    claims = { email: "alex@example.com", email_verified: true, name: "Alex Friend", picture: "http://img/a" };
    expect((await db.select().from(schema.settings))[0].signupMode).toBe("invite_only");
    expect(await signIn()).toEqual({ ok: false, reason: "not_invited" });
    expect((await db.select().from(schema.users)).find((u) => u.email === "alex@example.com")).toBeUndefined();
  });

  it("join_link: wrong code refused, right code creates an enabled non-GPP visitor with Google name/avatar", async () => {
    await setMode("join_link", "secret-code-123");
    expect(await signIn("nope")).toEqual({ ok: false, reason: "not_invited" });
    expect(await signIn()).toEqual({ ok: false, reason: "not_invited" });
    const res = await signIn("secret-code-123");
    expect(res).toMatchObject({ ok: true, created: true, signedUp: true });
    const u = (await db.select().from(schema.users)).find((x) => x.email === "alex@example.com")!;
    expect(u).toMatchObject({ role: "visitor", disabled: false, gppEnabled: false, name: "Alex Friend", avatarUrl: "http://img/a", joinedVia: "signup" });
    ids.Alex = u.id;
  });

  it("notifies the admins in-app, and by email unless they opted out of that category", async () => {
    const notes = (await db.select().from(schema.notifications)).filter((n) => n.kind === "new_member");
    expect(notes.map((n) => n.userId).sort()).toEqual([ids.Ada, ids.Bo].sort());
    expect(notes[0].title).toBe("New member: Alex Friend (alex@example.com)");
    expect(notes[0].href).toBe(`/people/${ids.Alex}`);
    expect(sent.map((m) => m.to)).toEqual(["ada@example.com"]); // Bo opted out of "members" email
  });

  it("signing in again later is a normal login, not another sign-up", async () => {
    const res = await signIn();
    expect(res).toMatchObject({ ok: true, created: false });
    expect((res as { signedUp?: boolean }).signedUp).toBeUndefined();
    expect((await db.select().from(schema.notifications)).filter((n) => n.kind === "new_member")).toHaveLength(2);
  });

  it("open: creates a visitor with no code, never an admin, even for an ADMIN-looking name", async () => {
    await setMode("open");
    claims = { email: "root@example.com", email_verified: true, name: "Administrator" };
    const res = await signIn();
    expect(res).toMatchObject({ ok: true, signedUp: true, user: { role: "visitor" } });
    expect((await db.select().from(schema.users)).filter((u) => u.joinedVia === "signup").every((u) => u.role === "visitor")).toBe(true);
  });

  it("a disabled user stays blocked in open mode; unverified is refused", async () => {
    claims = { email: "pat@example.com", email_verified: true };
    expect(await signIn()).toEqual({ ok: false, reason: "disabled" });
    claims = { email: "zed@example.com", email_verified: false };
    expect(await signIn()).toEqual({ ok: false, reason: "unverified" });
  });

  it("caps self sign-ups at 30 per 24h and alerts the admins once", async () => {
    const { SIGNUP_DAILY_LIMIT } = await import("@/lib/signup");
    const have = (await db.select().from(schema.users)).filter((u) => u.joinedVia === "signup").length;
    for (let i = have; i < SIGNUP_DAILY_LIMIT; i++) {
      claims = { email: `bulk${i}@example.com`, email_verified: true, name: `Bulk ${i}` };
      expect(await signIn()).toMatchObject({ ok: true });
    }
    claims = { email: "toomany@example.com", email_verified: true };
    expect(await signIn()).toEqual({ ok: false, reason: "signup_limit" });
    expect(await signIn()).toEqual({ ok: false, reason: "signup_limit" });
    const alerts = (await db.select().from(schema.notifications)).filter((n) => n.kind === "signup_limit");
    expect(alerts).toHaveLength(2); // one per admin, deduped per day
    expect((await db.select().from(schema.users)).find((u) => u.email === "toomany@example.com")).toBeUndefined();
  }, 60000);

  it("the settings actions are admin-only; saving join_link generates a code; regenerate changes it", async () => {
    const house = await import("@/app/actions/house");
    const fd = (m: string) => { const f = new FormData(); f.set("signupMode", m); return f; };
    currentUid = null;
    await expect(house.saveSignupMode(fd("open"))).rejects.toThrow();
    currentUid = ids.Alex; // a signed-up visitor
    await expect(house.saveSignupMode(fd("open"))).rejects.toThrow();
    await expect(house.regenerateJoinCode()).rejects.toThrow();
    currentUid = ids.Ada;
    await db.update(schema.settings).set({ signupMode: "invite_only", joinCode: null });
    await house.saveSignupMode(fd("bogus"));
    expect((await db.select().from(schema.settings))[0].signupMode).toBe("invite_only");
    await house.saveSignupMode(fd("join_link"));
    const a = (await db.select().from(schema.settings))[0];
    expect(a.signupMode).toBe("join_link");
    expect(a.joinCode).toMatch(/^[\w-]{20,}$/);
    await house.regenerateJoinCode();
    expect((await db.select().from(schema.settings))[0].joinCode).not.toBe(a.joinCode);
    await house.saveSignupMode(fd("open"));
    expect((await db.select().from(schema.settings))[0].signupMode).toBe("open");
  });
});
