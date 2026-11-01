import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { BggBusyError, fetchBggThings } from "./bgg";
import { applyChanges, diffFromBgg, fieldDef, summarizeCounts, type RefreshCtx } from "./bgg-fields";
import { ensureSettings } from "./data";
import { errorMessage, errorStack, reportError } from "./errors";

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface GameDiff {
  id: number;
  name: string;
  changes: { field: string; label: string; from: string; to: string }[];
  skippedLocked: { field: string; label: string }[];
}
export interface RunSummary {
  games: GameDiff[];
  byField: Record<string, number>;
  unchanged: number;
  /** BGG did not return the item (removed or merged) */
  notFound: number;
  continued?: boolean;
  /** diff list was capped */
  truncated?: boolean;
}
export type Run = typeof schema.bggRefreshRuns.$inferSelect;

export const BATCH = 20;
export const BATCH_DELAY_MS = 1100;
export const RUN_BUDGET_MS = 50_000;
const STALE_MS = 10 * 60_000;
const MAX_DIFFS = 400;
const DAY = 86_400_000;

const emptySummary = (): RunSummary => ({ games: [], byField: {}, unchanged: 0, notFound: 0 });

/** Which day-of-week bucket today is; a game is refreshed on the day where id % 7 matches, so every game is visited within any 7 days. */
export const weeklyBucket = (now: Date) => Math.floor(now.getTime() / DAY) % 7;
export const inWeeklySlice = (gameId: number, now: Date) => gameId % 7 === weeklyBucket(now);

/** The text shown for a run: counts for a finished run, a status line otherwise. */
export function runText(run: Pick<Run, "status" | "updatedGames" | "skippedLocked" | "processedGames" | "totalGames" | "error" | "changes">): string {
  const sum = (run.changes ?? emptySummary()) as RunSummary;
  const counts = summarizeCounts(run.updatedGames, sum.byField ?? {}, run.skippedLocked);
  if (run.status === "running") return `Refreshing ${run.processedGames} of ${run.totalGames}…`;
  if (run.status === "failed") return `Refresh failed: ${run.error ?? "unknown error"}`;
  if (run.status === "stopped") return `Stopped after ${run.processedGames} of ${run.totalGames} games (${run.error ?? "stopped"}). ${counts}`;
  return counts;
}

/** A run that says "running" but is older than 10 minutes died with its server: mark it failed so a new one can start. */
async function sweepStale(now: Date) {
  const db = await getDb();
  await db
    .update(schema.bggRefreshRuns)
    .set({ status: "failed", finishedAt: now, error: "Interrupted: the server stopped before the run finished." })
    .where(and(eq(schema.bggRefreshRuns.status, "running"), sql`${schema.bggRefreshRuns.startedAt} < ${new Date(now.getTime() - STALE_MS).toISOString()}`));
}

export async function lastRun(now: Date = new Date()): Promise<Run | null> {
  await sweepStale(now);
  const db = await getDb();
  return (await db.select().from(schema.bggRefreshRuns).orderBy(desc(schema.bggRefreshRuns.id)).limit(1))[0] ?? null;
}

export interface StartOpts {
  trigger: "manual" | "weekly";
  now?: Date;
}

/** Create the run row and pick the games. Returns null when one is already running or nothing needs refreshing. */
export async function startRun(opts: StartOpts): Promise<{ run: Run; ids: number[]; continued: boolean } | { skipped: "running" | "nothing" }> {
  const now = opts.now ?? new Date();
  await sweepStale(now);
  const db = await getDb();
  const running = (await db.select({ id: schema.bggRefreshRuns.id }).from(schema.bggRefreshRuns).where(eq(schema.bggRefreshRuns.status, "running")).limit(1))[0];
  if (running) return { skipped: "running" };
  let games = await db
    .select({ id: schema.games.id, last: schema.games.bggLastRefreshedAt })
    .from(schema.games)
    .where(and(eq(schema.games.bggSync, true), isNotNull(schema.games.bggId)))
    .orderBy(sql`${schema.games.bggLastRefreshedAt} asc nulls first`, asc(schema.games.id));
  let continued = false;
  if (opts.trigger === "weekly") games = games.filter((g) => inWeeklySlice(g.id, now));
  else {
    // a manual run that ran out of time or hit a busy BGG is continued: skip what it already refreshed
    const prev = (await db.select().from(schema.bggRefreshRuns).orderBy(desc(schema.bggRefreshRuns.id)).limit(1))[0];
    if (prev && prev.status === "stopped" && prev.trigger === "manual" && now.getTime() - prev.startedAt.getTime() < 6 * 3600_000) {
      const rest = games.filter((g) => g.last == null || g.last < prev.startedAt);
      if (rest.length > 0) {
        games = rest;
        continued = true;
      }
    }
  }
  if (games.length === 0) return { skipped: "nothing" };
  const [run] = await db.insert(schema.bggRefreshRuns).values({ trigger: opts.trigger, totalGames: games.length, startedAt: now, changes: { ...emptySummary(), continued } }).returning();
  return { run, ids: games.map((g) => g.id), continued };
}

export interface ExecOpts {
  token: string;
  fetchFn?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  delayMs?: number;
  budgetMs?: number;
  now?: () => Date;
}

/** Do the work of a run: batches of 20 BGG ids, ~1.1s apart, fresh data (cache bypassed), progress saved after every batch. */
export async function executeRun(runId: number, ids: number[], opts: ExecOpts): Promise<Run> {
  const { token, fetchFn, delayMs = BATCH_DELAY_MS, budgetMs = RUN_BUDGET_MS } = opts;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const clock = opts.now ?? (() => new Date());
  const t0 = Date.now();
  const db = await getDb();
  const everyone = await db.select({ id: schema.games.id, bggId: schema.games.bggId, isExpansion: schema.games.isExpansion, parentGameId: schema.games.parentGameId }).from(schema.games);
  const byBggId: RefreshCtx["byBggId"] = new Map();
  for (const g of everyone) if (g.bggId != null && !byBggId.has(g.bggId)) byBggId.set(g.bggId, { id: g.id, isExpansion: g.isExpansion, parentGameId: g.parentGameId });
  const parents = new Set(everyone.map((g) => g.parentGameId).filter((x): x is number => x != null));
  const prevSummary = ((await db.select().from(schema.bggRefreshRuns).where(eq(schema.bggRefreshRuns.id, runId)))[0]?.changes ?? emptySummary()) as RunSummary;
  const summary: RunSummary = { ...emptySummary(), continued: prevSummary.continued };
  let processed = 0;
  let updated = 0;
  let skipped = 0;
  const save = (fields: Partial<Run>) => db.update(schema.bggRefreshRuns).set({ processedGames: processed, updatedGames: updated, skippedLocked: skipped, changes: summary, ...fields }).where(eq(schema.bggRefreshRuns.id, runId));

  try {
    for (let i = 0; i < ids.length; i += BATCH) {
      if (i > 0) {
        if (Date.now() - t0 > budgetMs) {
          await save({ status: "stopped", finishedAt: clock(), error: "ran out of time; run it again to continue where it left off" });
          return (await db.select().from(schema.bggRefreshRuns).where(eq(schema.bggRefreshRuns.id, runId)))[0];
        }
        await sleep(delayMs);
      }
      const rows = await db.select().from(schema.games).where(inArray(schema.games.id, ids.slice(i, i + BATCH)));
      const wanted = [...new Set(rows.map((g) => g.bggId).filter((x): x is number => x != null))];
      const things = await fetchBggThings(wanted, token, { fetchFn, sleep, delayMs, force: true });
      for (const g of rows) {
        processed++;
        const t = g.bggId != null ? things.get(g.bggId) : undefined;
        if (!t) {
          summary.notFound++;
          continue;
        }
        const ctx: RefreshCtx = { gameId: g.id, byBggId, hasChildren: parents.has(g.id) };
        const diff = diffFromBgg(g, t, ctx, g.bggLockedFields);
        const patch: Record<string, unknown> = { ...applyChanges(diff.changes), bggLastRefreshedAt: clock() };
        await db.update(schema.games).set(patch).where(eq(schema.games.id, g.id));
        if (diff.changes.length) {
          updated++;
          for (const c of diff.changes) summary.byField[c.field] = (summary.byField[c.field] ?? 0) + 1;
          if (patch.parentGameId != null) byBggId.set(g.bggId as number, { id: g.id, isExpansion: true, parentGameId: patch.parentGameId as number });
        } else if (!diff.skippedLocked.length) summary.unchanged++;
        skipped += diff.skippedLocked.length;
        if (diff.changes.length || diff.skippedLocked.length) {
          if (summary.games.length < MAX_DIFFS) summary.games.push({ id: g.id, name: g.name, changes: diff.changes.map(({ field, label, from, to }) => ({ field, label, from, to })), skippedLocked: diff.skippedLocked });
          else summary.truncated = true;
        }
      }
      await save({});
    }
    await save({ status: "done", finishedAt: clock() });
  } catch (e) {
    const busy = e instanceof BggBusyError;
    const message = busy ? "BoardGameGeek is busy (it answered 'try later' twice); try again in a few minutes" : errorMessage(e);
    await save({ status: busy ? "stopped" : "failed", finishedAt: clock(), error: message });
    await reportError({ source: "sync", route: "bgg-refresh", message: `BGG refresh ${busy ? "stopped" : "failed"} after ${processed} of ${ids.length} games: ${message}`, stack: busy ? null : errorStack(e) });
  }
  return (await db.select().from(schema.bggRefreshRuns).where(eq(schema.bggRefreshRuns.id, runId)))[0];
}

/**
 * Daily cron hook. Does nothing at all unless the admin switched "Weekly automatic BGG refresh" on; then it
 * refreshes the games whose id falls in today's seventh (every synced game is visited within 7 days).
 */
export async function dailyBggJob(now: Date = new Date(), opts: Partial<ExecOpts> = {}): Promise<{ ok?: false; error?: string; skipped?: string; refreshed?: number }> {
  const settings = await ensureSettings();
  if (!settings.bggWeeklyRefresh) return { skipped: "off" };
  const token = opts.token ?? process.env.BGG_API_TOKEN;
  if (!token) {
    const error = "Weekly BGG refresh is on but BGG_API_TOKEN is not set.";
    await reportError({ source: "sync", route: "bgg-refresh", message: error });
    return { ok: false, error };
  }
  const started = await startRun({ trigger: "weekly", now });
  if ("skipped" in started) return { skipped: started.skipped };
  const run = await executeRun(started.run.id, started.ids, { ...opts, token });
  if (run.status === "failed" || (run.status === "stopped" && /busy/.test(run.error ?? ""))) return { ok: false, error: run.error ?? "BGG refresh failed" };
  return { refreshed: run.processedGames };
}

/** "Reset to BGG": unlock one field and immediately write BGG's current value for it. */
export async function resetFieldToBgg(gameId: number, field: string, opts: { token: string; fetchFn?: FetchFn; sleep?: (ms: number) => Promise<void> }): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const def = fieldDef(field);
  if (!def) return { ok: false, error: "Unknown field." };
  const db = await getDb();
  const g = (await db.select().from(schema.games).where(eq(schema.games.id, gameId)))[0];
  if (!g) return { ok: false, error: "Game not found." };
  if (g.bggId == null) return { ok: false, error: "This game isn't linked to BoardGameGeek." };
  let t;
  try {
    t = (await fetchBggThings([g.bggId], opts.token, { fetchFn: opts.fetchFn, sleep: opts.sleep, force: true })).get(g.bggId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "BoardGameGeek lookup failed." };
  }
  if (!t) return { ok: false, error: "BoardGameGeek has no data for this game id." };
  const everyone = await db.select({ id: schema.games.id, bggId: schema.games.bggId, isExpansion: schema.games.isExpansion, parentGameId: schema.games.parentGameId }).from(schema.games);
  const byBggId: RefreshCtx["byBggId"] = new Map();
  for (const x of everyone) if (x.bggId != null && !byBggId.has(x.bggId)) byBggId.set(x.bggId, { id: x.id, isExpansion: x.isExpansion, parentGameId: x.parentGameId });
  const ctx: RefreshCtx = { gameId: g.id, byBggId, hasChildren: everyone.some((x) => x.parentGameId === g.id) };
  const value = def.read(t, ctx);
  const locks = g.bggLockedFields.filter((k) => k !== field);
  const patch: Record<string, unknown> = { bggLockedFields: locks, bggLastRefreshedAt: new Date() };
  if (value !== undefined) Object.assign(patch, applyChanges([{ field: def.key, value }]));
  await db.update(schema.games).set(patch).where(eq(schema.games.id, g.id));
  return { ok: true, message: value === undefined ? `${def.label} unlocked (BoardGameGeek has no value for it).` : `${def.label} reset to BoardGameGeek's value.` };
}
