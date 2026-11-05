import type { getDb } from "@/db";

/** Run `build` as one atomic unit: a batch on Neon (HTTP), a transaction on PGlite. */
export async function atomically(db: Awaited<ReturnType<typeof getDb>>, build: (d: any) => any[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const anyDb = db as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const stmts = (d: unknown) => build(d);
  if (typeof anyDb.batch === "function") {
    const list = stmts(db);
    if (list.length) await anyDb.batch(list);
  } else {
    await anyDb.transaction(async (tx: unknown) => {
      for (const q of stmts(tx)) await q;
    });
  }
}
