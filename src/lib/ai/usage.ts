import { and, gte, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { dayKey, parseLocalInput } from "@/lib/time";
import { aiConfig } from "./config";
import { costMicros, microsToUsd, type TokenUsage } from "./cost";

/** [start of this calendar month, start of next month) in the house time zone. */
export function monthBounds(now: Date, tz: string): { start: Date; next: Date } {
  const [y, m] = dayKey(now, tz).split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const key = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, "0")}-01`;
  return { start: parseLocalInput(key(y, m), tz), next: parseLocalInput(key(ny, nm), tz) };
}

export async function recordUsage(p: { userId: number | null; feature: "chat" | "autotag"; conversationId?: number | null; model: string; usage: TokenUsage }, env: Record<string, string | undefined> = process.env): Promise<number> {
  const cost = costMicros(p.usage, aiConfig(env).prices);
  const db = await getDb();
  await db.insert(schema.aiUsage).values({ userId: p.userId, feature: p.feature, conversationId: p.conversationId ?? null, model: p.model, inputTokens: p.usage.inputTokens, outputTokens: p.usage.outputTokens, cacheReadTokens: p.usage.cacheReadTokens, cacheWriteTokens: p.usage.cacheWriteTokens, costMicros: cost });
  return cost;
}

export async function monthSpendMicros(now: Date, tz: string): Promise<number> {
  const { start, next } = monthBounds(now, tz);
  const db = await getDb();
  const [r] = await db.select({ n: sql<string>`coalesce(sum(${schema.aiUsage.costMicros}), 0)::text` }).from(schema.aiUsage).where(and(gte(schema.aiUsage.createdAt, start), lt(schema.aiUsage.createdAt, next)));
  return Number(r.n);
}

export interface BudgetStatus { spentUsd: number; budgetUsd: number; exceeded: boolean; resetsOn: Date }

export async function budgetStatus(now: Date, tz: string, env: Record<string, string | undefined> = process.env): Promise<BudgetStatus> {
  const budgetUsd = aiConfig(env).budgetUsd;
  const spent = await monthSpendMicros(now, tz);
  return { spentUsd: microsToUsd(spent), budgetUsd, exceeded: spent >= budgetUsd * 1_000_000, resetsOn: monthBounds(now, tz).next };
}
