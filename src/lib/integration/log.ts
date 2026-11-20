import { desc, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

const KEEP = 500;
let sinceCheck = 0;
let badBudget = { at: 0, n: 0 };

/** Records that a call happened (never its body). Logging must never break a request. */
export async function logIntegration(direction: "in" | "out", endpoint: string, status: number) {
  try {
    // unsigned noise (401s) is capped so a scanner cannot flood the table
    if (status === 401) {
      const now = Date.now();
      if (now - badBudget.at > 60_000) badBudget = { at: now, n: 0 };
      if (++badBudget.n > 10) return;
    }
    const db = await getDb();
    await db.insert(schema.integrationLog).values({ direction, endpoint: endpoint.slice(0, 120), status });
    if (++sinceCheck >= 25) {
      sinceCheck = 0;
      const cutoff = (await db.select({ id: schema.integrationLog.id }).from(schema.integrationLog).orderBy(desc(schema.integrationLog.id)).limit(1).offset(KEEP))[0];
      if (cutoff) await db.delete(schema.integrationLog).where(lt(schema.integrationLog.id, sql`${cutoff.id}`));
    }
  } catch {
    /* ignore */
  }
}

export async function recentIntegrationCalls(n = 20) {
  const db = await getDb();
  return db.select().from(schema.integrationLog).orderBy(desc(schema.integrationLog.id)).limit(n);
}
