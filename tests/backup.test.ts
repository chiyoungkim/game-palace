import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { decryptBytes, decryptString, encryptBytes, encryptString, parseKey } from "@/lib/crypto";
import { orderedTables, selectBackupsToKeep, unpackBackup, latestSchemaVersion, type BackupMeta } from "@/lib/backup-core";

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

describe("crypto", () => {
  const key = randomBytes(32);
  it("round-trips bytes and strings; a wrong key or tampering fails", () => {
    const enc = encryptBytes(Buffer.from("hello backups"), key);
    expect(enc.toString("utf8")).not.toContain("hello");
    expect(decryptBytes(enc, key).toString()).toBe("hello backups");
    expect(() => decryptBytes(enc, randomBytes(32))).toThrow(/key is wrong/);
    const bad = Buffer.from(enc);
    bad[bad.length - 1] ^= 1;
    expect(() => decryptBytes(bad, key)).toThrow();
    expect(decryptString(encryptString("refresh-token-123", key), key)).toBe("refresh-token-123");
    expect(encryptString("x", key)).not.toBe(encryptString("x", key)); // fresh IV each time
  });
  it("accepts 32-byte keys as hex or base64 and explains problems", () => {
    expect(parseKey(key.toString("hex")).equals(key)).toBe(true);
    expect(parseKey(key.toString("base64")).equals(key)).toBe(true);
    expect(() => parseKey("")).toThrow(/not set/);
    expect(() => parseKey("tooshort")).toThrow(/32 bytes/);
  });
});

describe("table ordering", () => {
  it("lists every table except backups, parents before children, and has no cycles", () => {
    const infos = orderedTables();
    const names = infos.map((i) => i.name);
    expect(names).not.toContain("backups");
    for (const t of ["users", "stays", "games", "app_errors", "grocery_items"]) expect(names).toContain(t);
    for (const info of infos) for (const d of info.deps) if (names.includes(d)) expect(names.indexOf(d), `${d} before ${info.name}`).toBeLessThan(names.indexOf(info.name));
    expect(infos.find((i) => i.name === "games")!.selfRefs.length).toBeGreaterThan(0);
  });
});

describe("retention", () => {
  const mk = (id: number, iso: string, status = "ok"): BackupMeta => ({ id, createdAt: new Date(iso), status });
  it("keeps 14 daily, 8 Sunday and 12 first-of-month backups and prunes the rest", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    const all: BackupMeta[] = [];
    for (let i = 0; i < 400; i++) all.push(mk(i + 1, new Date(now.getTime() - i * 86400_000).toISOString()));
    const { keep, prune } = selectBackupsToKeep(all, now);
    const kept = all.filter((b) => keep.includes(b.id));
    const days = kept.map((b) => b.createdAt.toISOString().slice(0, 10));
    // the 14 most recent days are all kept
    for (let i = 0; i < 14; i++) expect(days).toContain(new Date(now.getTime() - i * 86400_000).toISOString().slice(0, 10));
    const olderSundays = kept.filter((b) => b.createdAt < new Date(now.getTime() - 13 * 86400_000) && b.createdAt.getUTCDay() === 0);
    expect(olderSundays.length).toBeGreaterThan(0);
    expect(kept.filter((b) => b.createdAt.getUTCDay() === 0 && b.createdAt.getUTCDate() !== 1).length).toBeLessThanOrEqual(14 + 8);
    expect(kept.filter((b) => b.createdAt.getUTCDate() === 1).length).toBeLessThanOrEqual(12 + 3);
    expect(keep.length + prune.length).toBe(all.length);
    expect(prune.length).toBeGreaterThan(300);
    // very old non-special days are pruned; the newest 1st-of-month of last year is kept
    expect(kept.some((b) => b.createdAt.toISOString().startsWith("2026-10-01"))).toBe(true);
    expect(kept.some((b) => b.createdAt.toISOString().startsWith("2025-11-01"))).toBe(false);
  });
  it("keeps only the newest backup per day and prunes old failed rows", () => {
    const now = new Date("2026-11-10T12:00:00Z");
    const { keep, prune } = selectBackupsToKeep([mk(1, "2026-11-10T01:00:00Z"), mk(2, "2026-11-10T09:00:00Z"), mk(3, "2026-09-01T00:00:00Z", "failed"), mk(4, "2026-11-09T00:00:00Z", "failed")], now);
    expect(keep).toEqual([2]);
    expect(prune.sort()).toEqual([1, 3]);
  });
});

describe("backup round trip (real DB)", () => {
  let schema: typeof import("@/db").schema;
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  const ids: Record<string, number> = {};
  const store = new Map<string, Buffer>();
  let putCount = 0;
  const KEY = randomBytes(32).toString("base64");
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
      { name: "Vic Visitor", email: "vic@example.com", role: "visitor", notes: "secret-ish note" },
      { name: "Pia Partner", email: "pia@example.com", role: "visitor" },
    ]).returning();
    (globalThis as { __tok?: Record<number, string> }).__tok = {};
    for (const r of rows) {
      ids[r.name.split(" ")[0]] = r.id;
      (globalThis as { __tok?: Record<number, string> }).__tok![r.id] = await signSession(r.id);
    }
    const { eq } = await import("drizzle-orm");
    await db.update(schema.users).set({ partnerUserId: ids.Pia }).where(eq(schema.users.id, ids.Vic));
    await db.update(schema.users).set({ partnerUserId: ids.Vic }).where(eq(schema.users.id, ids.Pia));
    const [room] = await db.insert(schema.rooms).values({ name: "Loft", sleeps: 2, kind: "house" }).returning();
    await db.insert(schema.stays).values({ guestId: ids.Vic, partnerGuestId: ids.Pia, roomId: room.id, arriveAt: new Date("2026-12-01T20:00:00Z"), departAt: new Date("2026-12-04T16:00:00Z"), status: "approved", dietaryNotes: "vegetarian" });
    const [base] = await db.insert(schema.games).values({ name: "Wingspan", kind: "board", tags: ["engine", "solo"], minPlayers: 1, maxPlayers: 5 }).returning();
    await db.insert(schema.games).values([{ name: "Wingspan: EU", kind: "board", parentGameId: base.id, isExpansion: true }, { name: "Azul", kind: "board" }]);
    await db.insert(schema.recipes).values({ name: "Tacos", ingredients: [{ name: "beef", qty: 1, unit: "lb", aisle: "meat" }], tags: ["dinner"] });
    await db.insert(schema.guestFavorites).values({ userId: ids.Vic, category: "snack", item: "Takis" });
    await db.insert(schema.groceryLists).values({ weekStart: "2026-11-30" });
    await db.insert(schema.groceryItems).values({ listId: 1, name: "milk", qty: 1.5, sources: ["a", "b"] });
    await db.insert(schema.chores).values({ title: "Vacuum", weekdays: [1, 3], dueDate: "2026-12-01" });
    await db.insert(schema.notifications).values({ userId: ids.Vic, kind: "x", title: "hi", dedupeKey: "k" });
    process.env.BACKUP_ENCRYPTION_KEY = KEY;
    const { setBlobStore } = await import("@/lib/backup");
    setBlobStore({
      put: async (p, d) => { putCount++; store.set("mem:" + p, d); return { url: "mem:" + p }; },
      get: async (u) => store.get(u)!,
      del: async (urls) => { for (const u of urls) store.delete(u); },
    });
  });

  it("export -> encrypt -> upload -> download/decrypt -> restore into a fresh database reproduces everything", async () => {
    const { runBackup, downloadBackup } = await import("@/lib/backup");
    const { restoreInto } = await import("@/lib/backup-core");
    const { migrationsFolderUpTo } = await import("@/lib/restore-tools");
    const r = await runBackup("manual");
    expect(r.ok).toBe(true);
    const [row] = await db.select().from(schema.backups);
    expect(row.key).toMatch(/^backups\/[0-9a-f]{48}\/gp-\d{4}-\d{2}-\d{2}\.json\.gz\.enc$/);
    expect(row.schemaVersion).toBe(latestSchemaVersion());
    expect(row.rowCounts.users).toBe(3);
    const stored = store.get(row.blobUrl!)!;
    expect(stored.toString("utf8")).not.toContain("Wingspan"); // encrypted at rest
    const file = (await downloadBackup(row.id))!;
    expect(file.filename).toMatch(/\.json\.gz$/);
    const doc = unpackBackup(file.gz);
    expect(doc.rowCounts).toEqual(row.rowCounts);

    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite("memory://");
    await client.waitReady;
    const fresh = drizzle(client, { schema }) as never as typeof db;
    await migrate(fresh as never, { migrationsFolder: migrationsFolderUpTo(doc.schemaVersion) });
    await restoreInto(fresh, doc);
    for (const info of orderedTables()) {
      const a = await db.select().from(info.table);
      const b = await fresh.select().from(info.table);
      expect(b.length, info.name).toBe(a.length);
      const norm = (rows: unknown[]) => JSON.stringify((rows as { id?: number }[]).slice().sort((x, y) => (x.id ?? 0) - (y.id ?? 0)));
      expect(norm(b), info.name).toBe(norm(a));
    }
    // self references restored, sequences continue after the max id
    const vic = (await fresh.select().from(schema.users)).find((u) => u.name.startsWith("Vic"))!;
    expect(vic.partnerUserId).toBe(ids.Pia);
    const g = (await fresh.select().from(schema.games)).find((x) => x.isExpansion)!;
    expect(g.parentGameId).not.toBeNull();
    const [added] = await fresh.insert(schema.users).values({ name: "New", email: "new@example.com" }).returning();
    expect(added.id).toBe(4);
    // refuses a non-empty target unless forced
    await expect(restoreInto(fresh, doc)).rejects.toThrow(/already has/);
    await restoreInto(fresh, doc, { force: true });
    expect((await fresh.select().from(schema.users)).length).toBe(3);
    await client.close();
  }, 60000);

  it("a wrong key can't read a stored backup", async () => {
    const [row] = await db.select().from(schema.backups);
    expect(() => unpackBackup(store.get(row.blobUrl!)!, randomBytes(32))).toThrow(/key is wrong/);
    expect(() => unpackBackup(store.get(row.blobUrl!)!)).toThrow(/encrypted/);
  });

  it("missing or invalid key: alerts admins, uploads nothing, records a failed row", async () => {
    const { runBackup } = await import("@/lib/backup");
    const before = putCount;
    delete process.env.BACKUP_ENCRYPTION_KEY;
    const r = await runBackup("daily", new Date("2026-11-20T12:00:00Z"));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/BACKUP_ENCRYPTION_KEY/);
    expect(putCount).toBe(before);
    process.env.BACKUP_ENCRYPTION_KEY = "nope";
    expect((await runBackup("daily", new Date("2026-11-21T12:00:00Z"))).ok).toBe(false);
    expect(putCount).toBe(before);
    const errs = (await db.select().from(schema.appErrors)).filter((e) => e.source === "backup");
    expect(errs.length).toBeGreaterThan(0);
    const alerts = (await db.select().from(schema.notifications)).filter((n) => n.kind === "error" && n.userId === ids.Ada);
    expect(alerts.length).toBeGreaterThan(0);
    expect((await db.select().from(schema.backups)).filter((b) => b.status === "failed")).toHaveLength(2);
    process.env.BACKUP_ENCRYPTION_KEY = KEY;
  });

  it("daily cron reports a failed backup as a failed job without stopping the others", async () => {
    const { runDaily } = await import("@/lib/cron-daily");
    delete process.env.BACKUP_ENCRYPTION_KEY;
    const res = await runDaily(new Date("2026-11-22T12:00:00Z"));
    expect(res.jobs.find((j) => j.name === "backup")).toMatchObject({ ok: false });
    expect(res.jobs.find((j) => j.name === "digest")!.ok).toBe(true);
    process.env.BACKUP_ENCRYPTION_KEY = KEY;
    const ok = await runDaily(new Date("2026-11-23T12:00:00Z"));
    expect(ok.jobs.find((j) => j.name === "backup")!.ok).toBe(true);
  });

  it("pruning removes files and rows outside retention", async () => {
    const { pruneBackups } = await import("@/lib/backup");
    for (let d = 2; d <= 19; d++) {
      const iso = `2026-10-${String(d).padStart(2, "0")}T03:00:00Z`;
      await db.insert(schema.backups).values({ key: `backups/old/${d}`, blobUrl: `mem:old${d}`, size: 1, createdAt: new Date(iso) });
      store.set(`mem:old${d}`, Buffer.from("x"));
    }
    expect(await pruneBackups(new Date("2026-11-23T12:00:00Z"))).toBeGreaterThanOrEqual(1);
    expect(store.has("mem:old6")).toBe(false); // Tuesday outside the newest 14 days: pruned with its file
    expect((await db.select().from(schema.backups)).some((x) => x.key === "backups/old/6")).toBe(false);
    expect(store.has("mem:old4")).toBe(true); // a Sunday: kept as a weekly
    expect(store.has("mem:old19")).toBe(true); // recent: kept
  });

  it("download is admin only; visitors can't back up or fetch files; the blob URL stays server-side", async () => {
    const route = await import("@/app/api/backups/[id]/download/route");
    const actions = await import("@/app/actions/backups");
    const [row] = await db.select().from(schema.backups);
    const call = () => route.GET(new Request("http://x"), { params: Promise.resolve({ id: String(row.id) }) });
    asUser(null);
    expect((await call()).status).toBe(404);
    asUser("Vic");
    expect((await call()).status).toBe(404);
    await expect(actions.backupNow()).rejects.toThrow("Forbidden");
    asUser("Ada");
    const ok = await call();
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toContain("attachment");
    expect(unpackBackup(Buffer.from(await ok.arrayBuffer())).rowCounts.users).toBe(3);
    const root = path.resolve(__dirname, "..", "src");
    for (const f of ["app/(admin)/settings/backups/page.tsx", "app/api/backups/[id]/download/route.ts", "app/actions/backups.ts"]) expect(fs.readFileSync(path.join(root, f), "utf8")).not.toMatch(/blobUrl|blob_url/);
    expect(JSON.stringify(await actions.backupNow())).not.toContain("mem:");
  });
});
