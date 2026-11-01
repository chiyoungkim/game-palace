import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { balanceOf, earnedSince, netByUser } from "./gpp";
import { dayKey, startOfDayTz } from "./time";

type Db = Awaited<ReturnType<typeof getDb>>;
export type LedgerRow = typeof schema.gppLedger.$inferSelect;
type SourceType = LedgerRow["sourceType"];

/** People who earn GPP (opted in, not disabled). */
export async function optedInUsers(db?: Db) {
  const d = db ?? (await getDb());
  return (await d.select({ id: schema.users.id, name: schema.users.name, role: schema.users.role }).from(schema.users).where(and(eq(schema.users.gppEnabled, true), eq(schema.users.disabled, false)))).sort((a, b) => a.name.localeCompare(b.name));
}

export async function isOptedIn(userId: number | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const db = await getDb();
  const u = (await db.select({ g: schema.users.gppEnabled }).from(schema.users).where(eq(schema.users.id, userId)))[0];
  return !!u?.g;
}

export async function balanceFor(userId: number): Promise<number> {
  const db = await getDb();
  return balanceOf(await db.select({ delta: schema.gppLedger.delta }).from(schema.gppLedger).where(eq(schema.gppLedger.userId, userId)));
}

/** Append one earn row. Silently does nothing for 0 points or for someone not opted in. Returns the new row id. */
export async function earn(args: { userId: number | null; points: number; sourceType: SourceType; sourceId: number | null; createdById: number | null; note?: string | null }): Promise<number | null> {
  if (!args.userId || args.points <= 0 || !(await isOptedIn(args.userId))) return null;
  const db = await getDb();
  const [row] = await db.insert(schema.gppLedger).values({ userId: args.userId, delta: args.points, kind: "earn", sourceType: args.sourceType, sourceId: args.sourceId, note: args.note ?? null, createdById: args.createdById }).returning({ id: schema.gppLedger.id });
  return row.id;
}

/** Undo every not-yet-reversed earn row of one source with new reversal rows (history is never edited). Returns the points taken back. */
export async function reverseSource(sourceType: SourceType, sourceId: number, createdById: number | null, note = "Reversed"): Promise<number> {
  const db = await getDb();
  const rows = await db.select().from(schema.gppLedger).where(and(eq(schema.gppLedger.sourceType, sourceType), eq(schema.gppLedger.sourceId, sourceId)));
  const reversed = new Set(rows.filter((r) => r.kind === "reversal" && r.reversalOf != null).map((r) => r.reversalOf as number));
  const open = rows.filter((r) => r.kind === "earn" && !reversed.has(r.id));
  if (!open.length) return 0;
  await db.insert(schema.gppLedger).values(open.map((r) => ({ userId: r.userId, delta: -r.delta, kind: "reversal" as const, sourceType, sourceId, reversalOf: r.id, note, createdById })));
  return open.reduce((n, r) => n + r.delta, 0);
}

/** Move a credit: reverse whatever the old person still holds for this source and earn the same amount for the new one. */
export async function moveCredit(args: { sourceType: SourceType; sourceId: number; toUserId: number | null; points: number; createdById: number | null }): Promise<void> {
  const db = await getDb();
  const rows = await db.select().from(schema.gppLedger).where(and(eq(schema.gppLedger.sourceType, args.sourceType), eq(schema.gppLedger.sourceId, args.sourceId)));
  const holders = [...netByUser(rows).entries()].filter(([, n]) => n > 0);
  if (holders.length === 1 && holders[0][0] === args.toUserId) return;
  await reverseSource(args.sourceType, args.sourceId, args.createdById, "Credit moved");
  if (args.toUserId) await earn({ userId: args.toUserId, points: args.points, sourceType: args.sourceType, sourceId: args.sourceId, createdById: args.createdById, note: "Credit moved" });
}

export interface PersonPoints { id: number; name: string; role: string; balance: number; week: number; month: number; all: number }

/** Admin overview: every opted-in person's balance, earnings and recent activity. */
export async function loadPointsOverview(now: Date = new Date()) {
  const db = await getDb();
  const settings = (await db.select().from(schema.settings).limit(1))[0];
  const tz = settings?.timezone ?? "UTC";
  const people = await optedInUsers(db);
  const ledger = people.length ? await db.select().from(schema.gppLedger).where(inArray(schema.gppLedger.userId, people.map((p) => p.id))).orderBy(desc(schema.gppLedger.createdAt), desc(schema.gppLedger.id)) : [];
  const dayStart = startOfDayTz(now, tz);
  const weekAgo = new Date(dayStart.getTime() - 6 * 86400_000);
  const monthStart = startOfDayTz(new Date(`${dayKey(now, tz).slice(0, 7)}-01T12:00:00Z`), tz);
  const cards: PersonPoints[] = people.map((p) => {
    const mine = ledger.filter((l) => l.userId === p.id);
    return { ...p, balance: balanceOf(mine), week: earnedSince(mine, weekAgo), month: earnedSince(mine, monthStart), all: earnedSince(mine, null) };
  });
  return { tz, settings, cards, recent: ledger.slice(0, 40), nameOf: new Map(people.map((p) => [p.id, p.name])), rewards: settings?.gppRewards ?? [] };
}

/** A person's OWN points. Null when they are not opted in. Never takes anyone else's id from a request. */
export async function loadMyPoints(userId: number) {
  const db = await getDb();
  const u = (await db.select({ g: schema.users.gppEnabled }).from(schema.users).where(eq(schema.users.id, userId)))[0];
  if (!u?.g) return null;
  const rows = await db.select().from(schema.gppLedger).where(eq(schema.gppLedger.userId, userId)).orderBy(desc(schema.gppLedger.createdAt), desc(schema.gppLedger.id));
  return { balance: balanceOf(rows), history: rows.slice(0, 30).map((r) => ({ id: r.id, delta: r.delta, kind: r.kind, note: r.note, createdAt: r.createdAt })) };
}

/** One line for the weekly digest: "This week: Chiyoung 120 GPP, Sam 40 GPP". Empty when nobody earned anything. */
export async function weeklyDigestLine(now: Date = new Date()): Promise<string> {
  const { cards } = await loadPointsOverview(now);
  const parts = cards.filter((c) => c.week > 0).sort((a, b) => b.week - a.week).map((c) => `${c.name.split(/\s+/)[0]} ${c.week} GPP`);
  return parts.length ? `This week: ${parts.join(", ")}` : "";
}

export const TICK_AS_COOKIE = "gp_tick_as";

/**
 * Whom a tick or Done is credited to: an explicit choice ("none" or a person id), else the shared-device "Ticking as" cookie,
 * else the signed-in admin. Anyone who is not opted in simply earns nothing.
 */
export function resolveCredit(explicit: string | null | undefined, cookie: string | null | undefined, meId: number | null): number | null {
  for (const raw of [explicit, cookie]) {
    if (raw === "none") return null;
    if (raw && Number(raw) > 0) return Number(raw);
  }
  return meId;
}
