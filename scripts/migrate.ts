import "dotenv/config";
import path from "node:path";

async function main() {
  const folder = path.resolve(process.cwd(), "drizzle");
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    const { migrate } = await import("drizzle-orm/neon-http/migrator");
    await migrate(drizzle(neon(url)), { migrationsFolder: folder });
    console.log("Migrated Neon/Postgres database.");
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const dir = process.env.PGLITE_DIR ?? "./.pglite";
    const client = new PGlite(dir);
    await client.waitReady;
    await migrate(drizzle(client), { migrationsFolder: folder });
    await client.close();
    console.log(`Migrated local PGlite database at ${dir}.`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
