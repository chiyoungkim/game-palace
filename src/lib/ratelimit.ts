import { and, eq, gte, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

export const MAX_CREATES_PER_DAY = 20;

/**
 * Per-user limit on visitor creates (stay requests, comments, game requests, proposals...), to stop accidental spam.
 * Records the action when allowed. Returns false when the user is over the limit.
 */
export async function allowCreate(userId: number, kind: string, max = MAX_CREATES_PER_DAY, now: Date = new Date()): Promise<boolean> {
  const db = await getDb();
  const since = new Date(now.getTime() - 24 * 3600_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.userActions).where(and(eq(schema.userActions.userId, userId), ne(schema.userActions.kind, "client-error"), gte(schema.userActions.createdAt, since)));
  if (n >= max) return false;
  await db.insert(schema.userActions).values({ userId, kind });
  return true;
}

export const RATE_LIMIT_MESSAGE = "You've sent a lot of requests today. Please try again tomorrow, or message the hosts directly.";
