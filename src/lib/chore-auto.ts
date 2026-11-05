import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { nextDue } from "./chores";
import { ensureSettings } from "./data";
import { calendarTouched } from "./gcal-sync";
import { cleaningPoints, donePoints } from "./gpp";
import { earn, isOptedIn, reverseSource } from "./gpp-data";

type Chore = typeof schema.chores.$inferSelect;
type Tick = typeof schema.choreChecklistProgress.$inferSelect;
type Task = typeof schema.cleaningTasks.$inferSelect;

/** The tick that finished the list: latest time, ties broken by id. */
export function lastTick(ticks: Tick[]): Tick | null {
  return ticks.reduce<Tick | null>((best, t) => (!best || t.doneAt.getTime() > best.doneAt.getTime() || (t.doneAt.getTime() === best.doneAt.getTime() && t.id > best.id) ? t : best), null);
}

/** True when every checklist item of the chore has a tick for this occurrence. */
export function fullyTicked(checklist: { id: string }[], ticks: Pick<Tick, "itemId">[]): boolean {
  if (checklist.length === 0) return false;
  const have = new Set(ticks.map((t) => t.itemId));
  return checklist.every((i) => have.has(i.id));
}

/**
 * Record the completion of ONE occurrence (same record Done writes) because its checklist is fully ticked.
 * - never when the setting is off, the chore has no checklist, the occurrence is not the chore's current one, or it already has a completion
 * - doneAt = the last tick's time; credited = `credit` when given (the live tick, already resolved) else the last ticker
 * - per_chore pays the chore's points to the credited person; per_item pays nothing (every item paid when ticked)
 * Returns the new completion id, or null when nothing was recorded. Idempotent.
 */
export async function autoCompleteOccurrence(chore: Chore, occurrenceKey: string, opts: { now?: Date; credit?: { userId: number | null }; createdById?: number | null } = {}): Promise<number | null> {
  const db = await getDb();
  const settings = await ensureSettings();
  if (!settings.autoCompleteChores || !chore.active || chore.checklist.length === 0) return null;
  const now = opts.now ?? new Date();
  const comps = await db.select().from(schema.choreCompletions).where(eq(schema.choreCompletions.choreId, chore.id));
  if (comps.some((c) => c.forDate === occurrenceKey)) return null;
  const due = nextDue(chore, comps, now, settings.timezone);
  if (due.dueDay !== occurrenceKey || (due.state !== "overdue" && due.state !== "today" && due.state !== "upcoming")) return null;
  const ids = new Set(chore.checklist.map((i) => i.id));
  const ticks = (await db.select().from(schema.choreChecklistProgress).where(and(eq(schema.choreChecklistProgress.choreId, chore.id), eq(schema.choreChecklistProgress.occurrenceKey, occurrenceKey)))).filter((t) => ids.has(t.itemId));
  if (!fullyTicked(chore.checklist, ticks)) return null;
  const last = lastTick(ticks) as Tick;
  let creditedUserId: number | null;
  if (opts.credit) creditedUserId = opts.credit.userId;
  else {
    const who = last.creditedUserId ?? last.doneById ?? null;
    creditedUserId = who && (await isOptedIn(who)) ? who : null;
  }
  const points = donePoints(settings, { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length, checklist: chore.checklist }, ticks.map((t) => t.itemId));
  const [comp] = await db.insert(schema.choreCompletions).values({
    choreId: chore.id, doneAt: last.doneAt, doneByUserId: last.doneById, forDate: occurrenceKey, creditedUserId, pointsAwarded: points, autoCompleted: true,
  }).returning({ id: schema.choreCompletions.id });
  await earn({ userId: creditedUserId, points, sourceType: "chore_completion", sourceId: comp.id, createdById: opts.createdById ?? last.doneById });
  await db.update(schema.chores).set({ snoozedUntil: null }).where(eq(schema.chores.id, chore.id));
  await calendarTouched("chores");
  return comp.id;
}

/** Unticking an item of an auto-completed occurrence reopens it: the completion and its chore points are reversed. */
export async function reopenAutoCompleted(choreId: number, occurrenceKey: string, byId: number | null): Promise<boolean> {
  const db = await getDb();
  const rows = (await db.select().from(schema.choreCompletions).where(and(eq(schema.choreCompletions.choreId, choreId), eq(schema.choreCompletions.forDate, occurrenceKey)))).filter((c) => c.autoCompleted && !c.skipped);
  for (const c of rows) {
    await reverseSource("chore_completion", c.id, byId, "Reopened: checklist item unticked");
    await db.delete(schema.choreCompletions).where(eq(schema.choreCompletions.id, c.id));
  }
  if (rows.length) await calendarTouched("chores");
  return rows.length > 0;
}

/** Guest cleaning task: every checklist item ticked -> done (credited to `creditedUserId`). */
export async function autoCompleteTask(task: Task, opts: { creditedUserId: number | null; now?: Date; createdById?: number | null }): Promise<boolean> {
  const db = await getDb();
  const settings = await ensureSettings();
  if (!settings.autoCompleteChores || task.status !== "todo" || task.checklist.length === 0) return false;
  const done = new Set(task.checklistDone);
  if (!task.checklist.every((_, i) => done.has(i))) return false;
  const credited = opts.creditedUserId && (await isOptedIn(opts.creditedUserId)) ? opts.creditedUserId : null;
  const points = cleaningPoints(settings, task.kind);
  const [row] = await db.update(schema.cleaningTasks).set({ status: "done", doneAt: opts.now ?? new Date(), autoCompleted: true, creditedUserId: credited, pointsAwarded: points }).where(and(eq(schema.cleaningTasks.id, task.id), eq(schema.cleaningTasks.status, "todo"))).returning({ id: schema.cleaningTasks.id });
  if (!row) return false;
  await earn({ userId: credited, points, sourceType: "cleaning_task", sourceId: task.id, createdById: opts.createdById ?? null });
  return true;
}

export async function reopenAutoTask(task: Task, byId: number | null): Promise<boolean> {
  if (task.status !== "done" || !task.autoCompleted) return false;
  const db = await getDb();
  await reverseSource("cleaning_task", task.id, byId, "Reopened: checklist item unticked");
  await db.update(schema.cleaningTasks).set({ status: "todo", doneAt: null, autoCompleted: false, creditedUserId: null, pointsAwarded: null }).where(eq(schema.cleaningTasks.id, task.id));
  return true;
}

/**
 * Catch-up for existing data: any current occurrence that is fully ticked but was never completed is completed now
 * (doneAt = its last tick, credited = last ticker). Runs when chores data loads; idempotent.
 */
export async function autoCompleteCaughtUp(now: Date = new Date()): Promise<number> {
  const settings = await ensureSettings();
  if (!settings.autoCompleteChores) return 0;
  const db = await getDb();
  const [chores, comps, progress, tasks] = await Promise.all([
    db.select().from(schema.chores),
    db.select().from(schema.choreCompletions),
    db.select().from(schema.choreChecklistProgress),
    db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.status, "todo")),
  ]);
  let n = 0;
  for (const chore of chores) {
    if (!chore.active || chore.checklist.length === 0) continue;
    const mine = comps.filter((c) => c.choreId === chore.id);
    const due = nextDue(chore, mine, now, settings.timezone);
    if (!due.dueDay || (due.state !== "overdue" && due.state !== "today" && due.state !== "upcoming")) continue;
    const ticks = progress.filter((p) => p.choreId === chore.id && p.occurrenceKey === due.dueDay);
    if (!fullyTicked(chore.checklist, ticks)) continue;
    if (await autoCompleteOccurrence(chore, due.dueDay, { now })) n++;
  }
  for (const t of tasks) {
    if (t.checklist.length === 0) continue;
    if (await autoCompleteTask(t, { creditedUserId: null, now })) n++;
  }
  return n;
}
