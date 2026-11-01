import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fingerprint, scrub, shouldAlert, topFrame, isIgnorable } from "@/lib/errors";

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

describe("scrubbing", () => {
  it("removes emails, tokens, credentials and secrets", () => {
    const out = scrub("fail for alex@example.com with Bearer abc.def-123 at postgres://user:hunter2@host/db?token=XYZ123 key sk_live_abcdefghijklmnop eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOjF9.abcdefghijk deadbeefdeadbeefdeadbeefdeadbeef00");
    expect(out).not.toMatch(/alex@example|abc\.def|hunter2|XYZ123|sk_live|eyJhbGci|deadbeef/);
    expect(out).toContain("[email]");
  });
  it("leaves ordinary messages and file paths alone", () => {
    expect(scrub("Cannot read properties of undefined (reading 'name')")).toBe("Cannot read properties of undefined (reading 'name')");
    expect(scrub("at /home/claude/game-palace/src/app/actions/portal.ts:12")).toContain("portal.ts");
  });
});

describe("fingerprinting", () => {
  const stack = (line: number) => `Error: boom 42\n    at doThing (/app/src/lib/thing.ts:${line}:5)\n    at next/dist/x.js:1:1`;
  it("is stable across ids, line numbers and query strings", () => {
    const a = fingerprint({ message: "No stay 17 for alex@a.com", stack: stack(10), route: "/stays/17?x=1" });
    const b = fingerprint({ message: "No stay 99 for bob@b.com", stack: stack(80), route: "/stays/3" });
    expect(a).toBe(b);
  });
  it("differs by message, frame and route", () => {
    const base = { message: "boom", stack: stack(1), route: "/a" };
    expect(fingerprint(base)).not.toBe(fingerprint({ ...base, message: "different" }));
    expect(fingerprint(base)).not.toBe(fingerprint({ ...base, route: "/b" }));
    expect(fingerprint(base)).not.toBe(fingerprint({ ...base, stack: "Error\n    at other (/app/src/lib/other.ts:1:1)" }));
  });
  it("uses the application frame, not node_modules", () => {
    expect(topFrame("Error\n    at x (/app/node_modules/lib/a.js:1:1)\n    at mine (/app/src/z.ts:3:4)")).toContain("mine");
  });
  it("ignores control-flow errors", () => {
    expect(isIgnorable("NEXT_REDIRECT")).toBe(true);
    expect(isIgnorable("x", "NEXT_NOT_FOUND")).toBe(true);
    expect(isIgnorable("Forbidden")).toBe(true);
    expect(isIgnorable("real bug")).toBe(false);
  });
});

describe("alert throttling", () => {
  const now = new Date("2026-11-01T12:00:00Z");
  it("alerts on first occurrence, after resolve, and at most hourly", () => {
    expect(shouldAlert(null, now)).toBe(true);
    expect(shouldAlert({ resolvedAt: null, lastAlertedAt: new Date(now.getTime() - 30 * 60_000) }, now)).toBe(false);
    expect(shouldAlert({ resolvedAt: null, lastAlertedAt: new Date(now.getTime() - 61 * 60_000) }, now)).toBe(true);
    expect(shouldAlert({ resolvedAt: new Date(now.getTime() - 1000), lastAlertedAt: new Date(now.getTime() - 5000) }, now)).toBe(true);
  });
});

describe("error reporting (real DB)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const sent: { to: string; subject: string; text: string }[] = [];
  const asUser = (n: string | null) => { currentUid = n ? ids[n] : null; };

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
    const { setEmailTransport } = await import("@/lib/email");
    setEmailTransport(async (m) => { sent.push(m); });
  });

  const alertsFor = async (uid: number) => (await db.select().from(schema.notifications)).filter((n) => n.userId === uid && n.kind === "error");

  it("groups by fingerprint, alerts admins in-app and by email on first occurrence only, then hourly", async () => {
    const { reportError } = await import("@/lib/errors");
    const t0 = new Date("2026-11-01T12:00:00Z");
    const err = (n: number) => ({ source: "server" as const, message: `Failed for user ${n} alex@example.com token=abc123`, stack: "Error\n    at go (/app/src/x.ts:1:1)", route: `/stays/${n}` });
    expect((await reportError(err(1), t0))!.alerted).toBe(true);
    expect((await reportError(err(2), new Date(t0.getTime() + 60_000)))!.alerted).toBe(false);
    expect((await reportError(err(3), new Date(t0.getTime() + 3 * 3600_000)))!.alerted).toBe(true);
    const rows = await db.select().from(schema.appErrors);
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    expect(JSON.stringify(rows)).not.toMatch(/alex@example|abc123/);
    expect(await alertsFor(ids.Ada)).toHaveLength(2);
    expect(await alertsFor(ids.Vic)).toHaveLength(0);
    expect(sent.filter((m) => m.to === "ada@example.com" && /error/i.test(m.subject))).toHaveLength(2);
    expect(sent.some((m) => m.to === "vic@example.com")).toBe(false);
  });

  it("alerts again when an error recurs after being resolved", async () => {
    const { reportError, resolveAllErrors, unresolvedErrorCount } = await import("@/lib/errors");
    await resolveAllErrors();
    expect(await unresolvedErrorCount()).toBe(0);
    const t = new Date("2026-11-02T12:00:00Z");
    const r = await reportError({ source: "server", message: "Failed for user 9", stack: "Error\n    at go (/app/src/x.ts:1:1)", route: "/stays/9" }, t);
    expect(r!.alerted).toBe(true);
    expect(await unresolvedErrorCount()).toBe(1);
  });

  it("runJob isolates failures and reports them as cron errors", async () => {
    const { runJob } = await import("@/lib/errors");
    const a = await runJob("bad", async () => { throw new Error("job exploded"); });
    const b = await runJob("good", async () => 5);
    expect(a.ok).toBe(false);
    expect(b).toMatchObject({ ok: true, value: 5 });
    const rows = await db.select().from(schema.appErrors);
    expect(rows.find((r) => r.source === "cron")?.message).toContain("job exploded");
  });

  it("daily cron: one failing job doesn't stop the others", async () => {
    const { runDaily, DAILY_JOBS } = await import("@/lib/cron-daily");
    let ran = false;
    DAILY_JOBS.push({ name: "explodes", run: async () => { throw new Error("kaboom"); } }, { name: "after", run: async () => { ran = true; } });
    const res = await runDaily();
    DAILY_JOBS.length = 0;
    expect(ran).toBe(true);
    expect(res.jobs.find((j) => j.name === "explodes")!.ok).toBe(false);
    expect(res.jobs.find((j) => j.name === "digest")!.ok).toBe(true);
    // digest mentions errors in the last 24h
    const digests = (await db.select().from(schema.notifications)).filter((n) => n.kind === "digest");
    expect(digests.some((d) => /error/.test(d.body ?? ""))).toBe(true);
  });

  it("client-error endpoint: signed-in only, capped, rate limited, returns no data", async () => {
    const route = await import("@/app/api/client-error/route");
    const post = (body: string) => route.POST(new Request("http://x/api/client-error", { method: "POST", body, headers: { "content-length": String(body.length) } }));
    asUser(null);
    expect((await post(JSON.stringify({ message: "x" }))).status).toBe(401);
    asUser("Vic");
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify({ message: "x".repeat(5000) }))).status).toBe(413);
    const ok = await post(JSON.stringify({ message: "TypeError: client boom for vic@example.com", stack: "TypeError\n    at f (/_next/static/a.js:1:1)", route: "/shelf" }));
    expect(ok.status).toBe(204);
    expect(await ok.text()).toBe("");
    const row = (await db.select().from(schema.appErrors)).find((r) => r.source === "client")!;
    expect(row.message).not.toContain("vic@example.com");
    expect(row.userId).toBe(ids.Vic);
    let last = 204;
    for (let i = 0; i < 25; i++) last = (await post(JSON.stringify({ message: `distinct ${"abcdefghij"[i % 10]}${i}x` }))).status;
    expect(last).toBe(429);
  });

  it("visitors can't resolve errors, and no visitor code reads appErrors", async () => {
    const act = await import("@/app/actions/errors");
    asUser("Vic");
    const f = new FormData();
    f.set("id", "1");
    await expect(act.resolveErrorAction(f)).rejects.toThrow("Forbidden");
    await expect(act.resolveAllErrorsAction()).rejects.toThrow("Forbidden");
    const root = path.resolve(__dirname, "..", "src");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && /appErrors|listErrors|unresolvedErrorCount|errorsLast24h/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).replace(/\\/g, "/"));
      }
    };
    walk(root);
    const allowed = new Set(["db/schema.ts", "lib/errors.ts", "lib/cron-daily.ts", "app/actions/errors.ts"]);
    for (const h of hits) expect(allowed.has(h) || /^app\/\(admin\)\//.test(h), `${h} may not read errors`).toBe(true);
    for (const f2 of ["lib/portal-data.ts", "lib/visitor.ts"]) expect(fs.readFileSync(path.join(root, f2), "utf8")).not.toMatch(/appErrors/);
  });
});
