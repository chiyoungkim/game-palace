import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

export const LIMITS = {
  /** one value, serialised */
  valueBytes: 256 * 1024,
  /** everything one person stores for one applet */
  appletBytes: 2 * 1024 * 1024,
  keysPerApplet: 100,
  writesPerMinute: 60,
};
export const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/;

export class AppletError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

/* ---------------- write rate limit (per person, in memory) ---------------- */

const writes = new Map<number, number[]>();
export function allowWrite(userId: number, now: number = Date.now()): boolean {
  const recent = (writes.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= LIMITS.writesPerMinute) {
    writes.set(userId, recent);
    return false;
  }
  recent.push(now);
  writes.set(userId, recent);
  return true;
}
export const resetWriteLimits = () => writes.clear();

/* ---------------- validation ---------------- */

export function assertKey(key: string) {
  if (!KEY_PATTERN.test(key)) throw new AppletError(400, "bad_key", "That key isn't valid (letters, numbers, : _ - only, up to 64 characters).");
}

/** Values are JSON objects (not arrays, strings or null). Returns the serialised size. */
export function assertValue(value: unknown): number {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new AppletError(400, "bad_value", "The saved data must be a JSON object.");
  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    throw new AppletError(400, "bad_value", "The saved data isn't valid JSON.");
  }
  if (size > LIMITS.valueBytes) throw new AppletError(413, "too_large", `That is too big to save (${Math.ceil(size / 1024)} KB; the limit is ${LIMITS.valueBytes / 1024} KB per item).`);
  return size;
}

/* ---------------- operations (always scoped to ONE user) ---------------- */

export async function listKeys(userId: number, appletId: string) {
  const db = await getDb();
  return db.select({ key: schema.appletData.key, version: schema.appletData.version, sizeBytes: schema.appletData.sizeBytes, updatedAt: schema.appletData.updatedAt }).from(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId))).orderBy(schema.appletData.key);
}

export async function getValue(userId: number, appletId: string, key: string) {
  assertKey(key);
  const db = await getDb();
  const row = (await db.select().from(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId), eq(schema.appletData.key, key))))[0];
  return row ? { key: row.key, value: row.value, version: row.version, updatedAt: row.updatedAt } : null;
}

const currentVersion = async (userId: number, appletId: string, key: string) => {
  const db = await getDb();
  const row = (await db.select({ version: schema.appletData.version }).from(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId), eq(schema.appletData.key, key))))[0];
  return row?.version ?? 0;
};

/**
 * Saves one value. `expectedVersion` is what the caller last saw (0 = "should not exist yet"); a stale number is a 409.
 * Omit it for a plain overwrite.
 */
export async function putValue(userId: number, appletId: string, key: string, value: unknown, expectedVersion?: number, now: number = Date.now()): Promise<{ version: number; sizeBytes: number }> {
  assertKey(key);
  const size = assertValue(value);
  if (expectedVersion !== undefined && (!Number.isInteger(expectedVersion) || expectedVersion < 0)) throw new AppletError(400, "bad_version", "expectedVersion must be a whole number, 0 or more.");
  if (!allowWrite(userId, now)) throw new AppletError(429, "rate_limited", "You're saving very quickly. Slow down for a moment; your changes are still on screen.");
  const db = await getDb();
  const others = (await db.select({ key: schema.appletData.key, size: schema.appletData.sizeBytes }).from(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId))));
  const exists = others.some((o) => o.key === key);
  if (!exists && others.length >= LIMITS.keysPerApplet) throw new AppletError(413, "too_many_keys", `You've reached the limit of ${LIMITS.keysPerApplet} saved items for this tool.`);
  const used = others.filter((o) => o.key !== key).reduce((a, o) => a + o.size, 0);
  if (used + size > LIMITS.appletBytes) throw new AppletError(413, "quota", `Not enough room: this tool can store ${LIMITS.appletBytes / 1024 / 1024} MB per person and you're at ${(used / 1024 / 1024).toFixed(2)} MB. Delete something first.`);
  const at = new Date(now);
  const t = schema.appletData;
  if (expectedVersion === undefined) {
    const [row] = await db.insert(t).values({ appletId, userId, key, value: value as Record<string, unknown>, sizeBytes: size, version: 1, createdAt: at, updatedAt: at })
      .onConflictDoUpdate({ target: [t.appletId, t.userId, t.key], set: { value: value as Record<string, unknown>, sizeBytes: size, version: sql`${t.version} + 1`, updatedAt: at } }).returning({ version: t.version });
    return { version: row.version, sizeBytes: size };
  }
  if (expectedVersion === 0) {
    const [row] = await db.insert(t).values({ appletId, userId, key, value: value as Record<string, unknown>, sizeBytes: size, version: 1, createdAt: at, updatedAt: at }).onConflictDoNothing().returning({ version: t.version });
    if (!row) throw new AppletError(409, "conflict", "This was updated somewhere else.", { currentVersion: await currentVersion(userId, appletId, key) });
    return { version: row.version, sizeBytes: size };
  }
  const [row] = await db.update(t).set({ value: value as Record<string, unknown>, sizeBytes: size, version: sql`${t.version} + 1`, updatedAt: at })
    .where(and(eq(t.userId, userId), eq(t.appletId, appletId), eq(t.key, key), eq(t.version, expectedVersion))).returning({ version: t.version });
  if (!row) throw new AppletError(409, "conflict", "This was updated somewhere else.", { currentVersion: await currentVersion(userId, appletId, key) });
  return { version: row.version, sizeBytes: size };
}

export async function deleteValue(userId: number, appletId: string, key: string, now: number = Date.now()): Promise<boolean> {
  assertKey(key);
  if (!allowWrite(userId, now)) throw new AppletError(429, "rate_limited", "You're saving very quickly. Slow down for a moment.");
  const db = await getDb();
  const r = await db.delete(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId), eq(schema.appletData.key, key))).returning({ id: schema.appletData.id });
  return r.length > 0;
}

/** Everything this person stored for the applet, as a downloadable object. */
export async function exportAll(userId: number, appletId: string) {
  const db = await getDb();
  const rows = await db.select().from(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId))).orderBy(schema.appletData.key);
  return { applet: appletId, exportedAt: new Date().toISOString(), items: Object.fromEntries(rows.map((r) => [r.key, { version: r.version, updatedAt: r.updatedAt.toISOString(), value: r.value }])) };
}

export async function deleteAll(userId: number, appletId: string): Promise<number> {
  const db = await getDb();
  const r = await db.delete(schema.appletData).where(and(eq(schema.appletData.userId, userId), eq(schema.appletData.appletId, appletId))).returning({ id: schema.appletData.id });
  return r.length;
}

/** For the person's own profile card. */
export async function usageFor(userId: number) {
  const db = await getDb();
  const rows = await db.select({ appletId: schema.appletData.appletId, items: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${schema.appletData.sizeBytes}), 0)::int`, updatedAt: sql<Date | null>`max(${schema.appletData.updatedAt})` }).from(schema.appletData).where(eq(schema.appletData.userId, userId)).groupBy(schema.appletData.appletId);
  return new Map(rows.map((r) => [r.appletId, { items: r.items, bytes: r.bytes, updatedAt: r.updatedAt ? new Date(r.updatedAt) : null }]));
}

/** Admin view: counts only, never values and never per-person detail. */
export async function aggregateCounts() {
  const db = await getDb();
  return db.select({ appletId: schema.appletData.appletId, people: sql<number>`count(distinct ${schema.appletData.userId})::int`, items: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${schema.appletData.sizeBytes}), 0)::int` }).from(schema.appletData).groupBy(schema.appletData.appletId);
}
