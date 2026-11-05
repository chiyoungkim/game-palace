import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BLOB_MISSING_BACKUPS, BLOB_MISSING_UPLOADS, localDiskAllowed, resolveBlobToken, storageStatus } from "@/lib/blob-token";

describe("blob token resolution", () => {
  it("uses the default name, then any prefixed name, else null", () => {
    expect(resolveBlobToken({ BLOB_READ_WRITE_TOKEN: "a", GP_BLOB_READ_WRITE_TOKEN: "b" })).toBe("a");
    expect(resolveBlobToken({ GP_BLOB_READ_WRITE_TOKEN: "b" })).toBe("b");
    expect(resolveBlobToken({ STORE_2_BLOB_READ_WRITE_TOKEN: "z", STORE_1_BLOB_READ_WRITE_TOKEN: "y" })).toBe("y");
    expect(resolveBlobToken({ OTHER_TOKEN: "x", BLOB_READ_WRITE_TOKEN_OLD: "q", GP_BLOB_READ_WRITE_TOKEN: "" })).toBeNull();
    expect(resolveBlobToken({})).toBeNull();
  });
  it("allows local disk only in development (or with LOCAL_STORAGE=1 in production), never on Vercel", () => {
    expect(localDiskAllowed({ NODE_ENV: "development" })).toBe(true);
    expect(localDiskAllowed({ NODE_ENV: "test" })).toBe(true);
    expect(localDiskAllowed({ NODE_ENV: "production" })).toBe(false);
    expect(localDiskAllowed({ NODE_ENV: "production", LOCAL_STORAGE: "1" })).toBe(true);
    expect(localDiskAllowed({ NODE_ENV: "development", VERCEL: "1" })).toBe(false);
    expect(localDiskAllowed({ NODE_ENV: "production", VERCEL_ENV: "production", LOCAL_STORAGE: "1" })).toBe(false);
  });
  it("status line", () => {
    expect(storageStatus({ GP_BLOB_READ_WRITE_TOKEN: "t" })).toEqual({ connected: true, text: "Connected (Vercel Blob)" });
    const s = storageStatus({ VERCEL: "1" });
    expect(s.connected).toBe(false);
    expect(s.text).toMatch(/^Not connected: connect a Blob store to this project \(Storage tab\) so BLOB_READ_WRITE_TOKEN is set, then redeploy/);
    expect(storageStatus({ NODE_ENV: "development" }).text).toMatch(/local development/);
  });
});

describe("no disk fallback on Vercel", () => {
  let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
  let schema: typeof import("@/db").schema;
  beforeAll(async () => {
    process.env.PGLITE_DIR = "memory://";
    const dbmod = await import("@/db");
    schema = dbmod.schema;
    db = await dbmod.getDb();
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: path.resolve(__dirname, "..", "drizzle") });
    await db.insert(schema.settings).values({ icsToken: "tok" });
    process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    const { setBlobStore } = await import("@/lib/backup");
    setBlobStore(null);
  });
  afterEach(() => vi.unstubAllEnvs());

  const png = () => new File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });

  it("backups fail with the actionable message, are recorded, and alert once (deduped)", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const { runBackup } = await import("@/lib/backup");
    const a = await runBackup("daily", new Date("2026-11-01T08:00:00Z"));
    const b = await runBackup("daily", new Date("2026-11-02T08:00:00Z"));
    for (const r of [a, b]) {
      expect(r.ok).toBe(false);
      expect((r as { error: string }).error).toBe(BLOB_MISSING_BACKUPS);
    }
    expect(BLOB_MISSING_BACKUPS).toBe("Backups need Vercel Blob storage: connect a Blob store to this project (Storage tab) so BLOB_READ_WRITE_TOKEN is set, then redeploy");
    const failed = (await db.select().from(schema.backups)).filter((r) => r.status === "failed");
    expect(failed).toHaveLength(2);
    expect(failed[0].error).toBe(BLOB_MISSING_BACKUPS);
    const errs = (await db.select().from(schema.appErrors)).filter((e) => e.source === "backup");
    expect(errs).toHaveLength(1);
    expect(errs[0].message).toBe(BLOB_MISSING_BACKUPS);
  });

  it("production without LOCAL_STORAGE=1 also refuses; a prefixed token is accepted instead", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const { saveUpload } = await import("@/lib/uploads");
    await expect(saveUpload(png())).rejects.toThrow(BLOB_MISSING_UPLOADS);
    const put = vi.fn(async () => ({ url: "https://blob.example/games/x.png", pathname: "games/x.png" }));
    vi.doMock("@vercel/blob", () => ({ put }));
    vi.stubEnv("GP_BLOB_READ_WRITE_TOKEN", "tok-prefixed");
    await expect(saveUpload(png())).resolves.toBe("/api/uploads/blob/games/x.png");
    expect(put).toHaveBeenCalledWith(expect.stringMatching(/^games\//), expect.anything(), expect.objectContaining({ access: "private", token: "tok-prefixed" }));
    vi.doUnmock("@vercel/blob");
  });

  it("uploads on Vercel throw the message the admin sees in the form", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const { saveUpload } = await import("@/lib/uploads");
    await expect(saveUpload(png())).rejects.toThrow("Photo uploads need Vercel Blob storage: connect a Blob store");
  });

  it("local development still writes to disk", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const { saveUpload, UPLOAD_DIR } = await import("@/lib/uploads");
    const url = await saveUpload(png());
    expect(url).toMatch(/^\/api\/uploads\/.+\.png$/);
    await rm(path.join(UPLOAD_DIR, url.split("/").pop()!), { force: true });
    const { runBackup, downloadBackup } = await import("@/lib/backup");
    const r = await runBackup("manual", new Date("2026-11-03T08:00:00Z"));
    expect(r.ok).toBe(true);
    const row = (await db.select().from(schema.backups)).find((x) => x.status === "ok")!;
    expect(row.blobUrl).toMatch(/^file:/);
    expect(await downloadBackup(row.id)).not.toBeNull();
    await rm(path.join(process.cwd(), ".backups", path.dirname(row.key)), { recursive: true, force: true });
  });
});
