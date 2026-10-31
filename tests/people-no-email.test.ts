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

/** Server actions end in redirect() on success; the mock turns that into a throw. */
async function run(p: Promise<{ ok?: boolean; error?: string } | null | void>): Promise<{ ok?: boolean; error?: string } | null | void> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("NEXT_REDIRECT")) return { ok: true };
    throw e;
  }
}

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("people without email", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let adminId = 0;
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
    const [a] = await db.insert(schema.users).values({ name: "Ada Admin", email: "ada@example.com", role: "admin" }).returning();
    adminId = a.id;
    (globalThis as { __tok?: Record<number, string> }).__tok = { [a.id]: await signSession(a.id) };
    currentUid = a.id;
  });

  it("can be added with no email, and several can coexist", async () => {
    const { savePerson } = await import("@/app/actions/people");
    expect((await run(savePerson(null, fd({ name: "Casey Brooks", email: "" }))))?.ok).toBe(true);
    expect((await run(savePerson(null, fd({ name: "Dana Fox", email: "  " }))))?.ok).toBe(true);
    const rows = (await db.select().from(schema.users)).filter((u) => u.email == null);
    expect(rows.map((r) => r.name).sort()).toEqual(["Casey Brooks", "Dana Fox"]);
    expect(rows.every((r) => r.role === "visitor")).toBe(true);
  });

  it("lowercases emails and rejects duplicates", async () => {
    const { savePerson } = await import("@/app/actions/people");
    expect((await run(savePerson(null, fd({ name: "Eli", email: "Eli@Example.com" }))))?.ok).toBe(true);
    expect((await db.select().from(schema.users)).some((u) => u.email === "eli@example.com")).toBe(true);
    expect((await run(savePerson(null, fd({ name: "Eli2", email: "ELI@example.com" }))))?.error).toMatch(/already exists/);
  });

  it("refuses to make an email-less person an admin or add an admin without email", async () => {
    const { savePerson, setPersonRole } = await import("@/app/actions/people");
    expect((await run(savePerson(null, fd({ name: "Boss", email: "", role: "admin" }))))?.error).toMatch(/email/i);
    const casey = (await db.select().from(schema.users)).find((u) => u.name === "Casey Brooks")!;
    expect((await run(setPersonRole(null, fd({ id: String(casey.id), role: "admin" }))))?.error).toMatch(/email/i);
  });

  it("can have a stay and cannot sign in", async () => {
    const { saveStay } = await import("@/app/actions/stays");
    const casey = (await db.select().from(schema.users)).find((u) => u.name === "Casey Brooks")!;
    const r = await run(saveStay(null, fd({ guestId: String(casey.id), arriveAt: "2026-12-01T16:00", departAt: "2026-12-03T11:00", visibility: "public" })));
    expect(r?.error).toBeUndefined();
    expect((await db.select().from(schema.stays)).some((s) => s.guestId === casey.id)).toBe(true);
    const { isAdminEmail } = await import("@/lib/roles");
    expect(isAdminEmail(null, ["ada@example.com"])).toBe(false);
    expect(adminId).toBeGreaterThan(0);
  });
});
