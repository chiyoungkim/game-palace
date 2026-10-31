import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const g = globalThis as unknown as { __gpDb?: Promise<Db> };

async function create(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    return drizzle(neon(url), { schema }) as unknown as Db;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const dir = process.env.PGLITE_DIR ?? "./.pglite";
  const client = new PGlite(dir);
  await client.waitReady;
  return drizzle(client, { schema }) as unknown as Db;
}

/** Lazily created singleton. Neon over HTTP in production, PGlite (./.pglite) when DATABASE_URL is unset. */
export function getDb(): Promise<Db> {
  if (!g.__gpDb) g.__gpDb = create();
  return g.__gpDb;
}

export { schema };
