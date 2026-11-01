import "dotenv/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getDb } from "../src/db";
import { restoreInto, unpackBackup } from "../src/lib/backup-core";
import { parseKey } from "../src/lib/crypto";
import { migrationsFolderUpTo } from "../src/lib/restore-tools";

/**
 * npm run db:restore -- <file> [--decrypt] [--force]
 * Restores a backup into the database DATABASE_URL points at (an EMPTY one: a new Neon database or branch).
 * 1. migrates the empty database to the backup's schema version, 2. inserts every table in foreign-key order, 3. resets id sequences.
 */
async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  const force = args.includes("--force");
  if (!file) throw new Error("Usage: npm run db:restore -- <backup file> [--decrypt] [--force]");
  if (!process.env.DATABASE_URL && !process.env.PGLITE_DIR) console.log("DATABASE_URL is not set: restoring into the local PGlite database (./.pglite).");
  const key = args.includes("--decrypt") || process.env.BACKUP_ENCRYPTION_KEY ? parseKey(process.env.BACKUP_ENCRYPTION_KEY, "BACKUP_ENCRYPTION_KEY") : undefined;
  const doc = unpackBackup(readFileSync(file), key);
  console.log(`Backup from ${doc.createdAt}, schema ${doc.schemaVersion}, ${Object.values(doc.rowCounts).reduce((a, b) => a + b, 0)} rows.`);
  const folder = migrationsFolderUpTo(doc.schemaVersion);
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    const { migrate } = await import("drizzle-orm/neon-http/migrator");
    await migrate(drizzle(neon(url)), { migrationsFolder: folder });
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const client = new PGlite(process.env.PGLITE_DIR ?? "./.pglite");
    await client.waitReady;
    await migrate(drizzle(client), { migrationsFolder: folder });
    await client.close();
  }
  console.log(`Database migrated to ${doc.schemaVersion}. Restoring rows...`);
  const restored = await restoreInto(await getDb(), doc, { force });
  for (const [t, n] of Object.entries(restored)) if (n) console.log(`  ${t}: ${n}`);
  console.log(`Done. Deploy the app against this database; the next deploy runs any newer migrations automatically.`);
  void path;
}
main().then(() => process.exit(0)).catch((e) => { console.error(String(e.message ?? e)); process.exit(1); });
