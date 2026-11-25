import { and, eq, gte, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

export const MAX_CREATES_PER_DAY = 20;

/**
 * Per-user limit on visitor creates (stay requests, comments, game requests, proposals...), to stop accidental spam.
 * Records the action when allowed. Returns false when the user is over the limit.
 */
export async function allowCreate(userId: number, kind: string, max = MAX_CREATES_PER_DAY, now: Date = new Date()): Promise<boolean> {
  const db = await getDb();
  const since = new Date(now.getTime() - 24 * 3600_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.userActions).where(and(eq(schema.userActions.userId, userId), notInArray(schema.userActions.kind, ["client-error", "chat"]), gte(schema.userActions.createdAt, since)));
  if (n >= max) return false;
  await db.insert(schema.userActions).values({ userId, kind });
  return true;
}

export const RATE_LIMIT_MESSAGE = "You've sent a lot of requests today. Please try again tomorrow, or message the hosts directly.";

export const CHAT_MESSAGES_PER_HOUR = { visitor: 30, admin: 120 } as const;

/**
 * Per-user limit on assistant messages: visitors 30 an hour, admins 120. Counted in the same action log (kind "chat", which the daily
 * create limit ignores) so deleting a conversation can't reset it. Records the message when allowed.
 */
export async function allowChatMessage(userId: number, role: "admin" | "visitor", now: Date = new Date()): Promise<{ ok: true } | { ok: false; limit: number }> {
  const db = await getDb();
  const limit = CHAT_MESSAGES_PER_HOUR[role];
  const since = new Date(now.getTime() - 3600_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.userActions).where(and(eq(schema.userActions.userId, userId), eq(schema.userActions.kind, "chat"), gte(schema.userActions.createdAt, since)));
  if (n >= limit) return { ok: false, limit };
  await db.insert(schema.userActions).values({ userId, kind: "chat", createdAt: now });
  return { ok: true };
}
