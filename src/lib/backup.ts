import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { exportDatabase, latestSchemaVersion, packBackup, selectBackupsToKeep, unpackBackup } from "./backup-core";
import { BLOB_MISSING_BACKUPS, localDiskAllowed, resolveBlobToken } from "./blob-token";
import { parseKey } from "./crypto";
import { errorMessage, errorStack, reportError } from "./errors";

export interface BlobStore {
  put(pathname: string, data: Buffer): Promise<{ url: string }>;
  get(url: string): Promise<Buffer>;
  del(urls: string[]): Promise<void>;
}

let override: BlobStore | null = null;
/** Tests inject an in-memory store. */
export const setBlobStore = (s: BlobStore | null) => { override = s; };

const BACKUP_DIR = path.join(process.cwd(), ".backups");

function defaultStore(): BlobStore {
  const token = resolveBlobToken();
  if (token) {
    return {
      async put(pathname, data) {
        const { put } = await import("@vercel/blob");
        // The store is shared with game photos (public). The path is random and the content is encrypted.
        const b = await put(pathname, data, { access: "public", token, addRandomSuffix: false, contentType: "application/octet-stream" });
        return { url: b.url };
      },
      async get(url) {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`Could not read the backup file (${res.status})`);
        return Buffer.from(await res.arrayBuffer());
      },
      async del(urls) {
        if (urls.length === 0) return;
        const { del } = await import("@vercel/blob");
        await del(urls, { token });
      },
    };
  }
  if (!localDiskAllowed()) throw new Error(BLOB_MISSING_BACKUPS);
  // local development: files under ./.backups
  return {
    async put(pathname, data) {
      const file = path.join(BACKUP_DIR, pathname);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, data);
      return { url: `file:${pathname}` };
    },
    async get(url) {
      return readFile(path.join(BACKUP_DIR, url.replace(/^file:/, "")));
    },
    async del(urls) {
      for (const u of urls) await rm(path.dirname(path.join(BACKUP_DIR, u.replace(/^file:/, ""))), { recursive: true, force: true });
    },
  };
}
const store = () => override ?? defaultStore();

export interface BackupResult {
  ok: boolean;
  id?: number;
  error?: string;
  size?: number;
  pruned?: number;
}

/**
 * Export every table, gzip, encrypt (AES-256-GCM) and upload under an unguessable path. A missing or invalid key raises an
 * admin alert and uploads nothing. Failures are recorded in `backups` and reported through error alerts.
 */
export async function runBackup(trigger: "daily" | "manual" = "daily", now: Date = new Date()): Promise<BackupResult> {
  const db = await getDb();
  const fail = async (message: string, key = `failed-${now.getTime()}-${randomBytes(3).toString("hex")}`): Promise<BackupResult> => {
    await db.insert(schema.backups).values({ key, status: "failed", error: message.slice(0, 500), trigger, createdAt: now, schemaVersion: latestSchemaVersion() }).onConflictDoNothing();
    return { ok: false, error: message };
  };
  let key: Buffer;
  try {
    key = parseKey(process.env.BACKUP_ENCRYPTION_KEY, "BACKUP_ENCRYPTION_KEY");
  } catch (e) {
    const message = `Backup skipped: ${errorMessage(e)}. No backup was made. Set BACKUP_ENCRYPTION_KEY in Vercel (see README).`;
    await reportError({ source: "backup", route: "backup:key", message });
    return fail(message);
  }
  try {
    const target = store(); // fails fast (before exporting) when no storage is available
    const doc = await exportDatabase(db, now);
    const { encrypted } = packBackup(doc, key);
    const pathname = `backups/${randomBytes(24).toString("hex")}/gp-${now.toISOString().slice(0, 10)}.json.gz.enc`;
    const blob = await target.put(pathname, encrypted);
    const [row] = await db.insert(schema.backups).values({ key: pathname, blobUrl: blob.url, size: encrypted.length, rowCounts: doc.rowCounts, schemaVersion: doc.schemaVersion, status: "ok", trigger, createdAt: now }).returning();
    const pruned = await pruneBackups(now);
    return { ok: true, id: row.id, size: encrypted.length, pruned };
  } catch (e) {
    const msg = errorMessage(e);
    const message = msg === BLOB_MISSING_BACKUPS ? msg : `Backup failed: ${msg}`;
    await reportError({ source: "backup", route: "backup:run", message, stack: errorStack(e) });
    return fail(message);
  }
}

/** Delete backups outside the retention window (blob first, then the row). */
export async function pruneBackups(now: Date = new Date()): Promise<number> {
  const db = await getDb();
  const all = await db.select().from(schema.backups);
  const { prune } = selectBackupsToKeep(all.map((b) => ({ id: b.id, createdAt: b.createdAt, status: b.status })), now);
  if (prune.length === 0) return 0;
  const rows = all.filter((b) => prune.includes(b.id));
  const urls = rows.map((r) => r.blobUrl).filter((u): u is string => !!u);
  try {
    await store().del(urls);
  } catch (e) {
    await reportError({ source: "backup", route: "backup:prune", message: `Could not delete old backup files: ${errorMessage(e)}` });
    return 0; // keep the rows so the files aren't orphaned
  }
  await db.delete(schema.backups).where(inArray(schema.backups.id, prune));
  return prune.length;
}

/** Admin download: decrypt on the server and return the gzipped JSON. The blob URL never leaves the server. */
export async function downloadBackup(id: number): Promise<{ filename: string; gz: Buffer } | null> {
  const db = await getDb();
  const row = (await db.select().from(schema.backups).where(eq(schema.backups.id, id)))[0];
  if (!row || row.status !== "ok" || !row.blobUrl) return null;
  const key = parseKey(process.env.BACKUP_ENCRYPTION_KEY, "BACKUP_ENCRYPTION_KEY");
  const bytes = await store().get(row.blobUrl);
  const { decryptBytes } = await import("./crypto");
  const gz = decryptBytes(bytes, key);
  unpackBackup(gz); // validates it parses
  return { filename: `game-palace-backup-${row.createdAt.toISOString().slice(0, 10)}.json.gz`, gz };
}

/** The daily job body (failure already alerted; the result tells the cron summary). */
export const dailyBackupJob = (now: Date): Promise<BackupResult> => runBackup("daily", now);
