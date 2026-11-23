import { asc, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { autoCompleteCaughtUp } from "./chore-auto";
import { guestConflict, nextDue, type Due, type DueState } from "./chores";
import { ensureSettings } from "./data";
import { computeNotes, emptyNotes, orderByDeps, pendingOf, type Dep, type DepChoreInfo, type RowDepNotes } from "./chore-deps";
import { choreTotal, cleaningPoints, donePoints, itemValue, modeOf } from "./gpp";
import { attachGuests, guestNamesOf, joinNames } from "./stay-guests";
import { dayKey, shiftDayKey } from "./time";

export type ChoreRow = typeof schema.chores.$inferSelect;
export type CompletionRow = typeof schema.choreCompletions.$inferSelect;

export type TodoGroup = "overdue" | "today" | "week";
export interface TodoItem {
  key: string;
  kind: "chore" | "cleaning";
  id: number;
  title: string;
  area: string | null;
  minutes: number | null;
  assigneeId: number | null;
  dueDay: string;
  group: TodoGroup;
  overdueDays: number;
  conflict: { suggestedDay: string | null } | null;
  /** only fixed-schedule chores can be skipped */
  canSkip: boolean;
  category: string | null;
  urgent: boolean;
  checklist: { id: string; text: string; spaceId?: number | null; points?: number }[];
  /** itemId -> what ticking it is worth right now (empty outside per-item mode) */
  itemValues: Record<string, number>;
  /** itemId -> what that tick actually paid (from the ledger) */
  itemPaid: Record<string, number>;
  /** everything the chore can pay ("85 GPP"); null for guest cleaning */
  worth: number | null;
  doneIds: string[];
  /** guest-generated cleaning items: label ("Guest turnover") and the guest the task is for */
  /** GPP this Done is worth right now (0 when nobody would be credited does not matter: the form decides) */
  points: number;
  /** itemId -> initial of the person credited with ticking it */
  doneBy: Record<string, string>;
  tag?: string | null;
  guestName?: string | null;
  /** "Do after…" notes (only while the earlier task is due/overdue and not done) */
  dep: RowDepNotes;
}

export interface ChoreState {
  chore: ChoreRow;
  completions: CompletionRow[];
  due: Due;
  conflict: { suggestedDay: string | null } | null;
}

/** Everything the chore screens need, computed once per request. */
export async function loadChores(now: Date = new Date()) {
  await autoCompleteCaughtUp(now); // fully-ticked occurrences that never got Done are completed here (idempotent)
  const db = await getDb();
  const settings = await ensureSettings();
  const tz = settings.timezone;
  const [chores, completions, stays, tasks, rooms, users, progress, doneTasks, itemLedger, depRows] = await Promise.all([
    db.select().from(schema.chores).orderBy(asc(schema.chores.title)),
    db.select().from(schema.choreCompletions).orderBy(desc(schema.choreCompletions.doneAt)),
    db.select().from(schema.stays).where(eq(schema.stays.status, "approved")).then((r) => attachGuests(r)),
    db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.status, "todo")).orderBy(asc(schema.cleaningTasks.dueAt)),
    db.select().from(schema.rooms),
    db.select().from(schema.users).orderBy(asc(schema.users.name)),
    db.select().from(schema.choreChecklistProgress),
    db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.status, "done")).orderBy(desc(schema.cleaningTasks.doneAt)),
    db.select().from(schema.gppLedger).where(eq(schema.gppLedger.sourceType, "checklist_item")),
    db.select().from(schema.choreDependencies).orderBy(asc(schema.choreDependencies.id)),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const guestOfStay = new Map(stays.map((st) => [st.id, joinNames(guestNamesOf(st, new Map(users.map((u) => [u.id, u])), { firstOnly: true })) || null]));
  // Only guests staying in the house matter for "avoid when guests"; external rooms are elsewhere.
  const externalRoomIds = new Set(rooms.filter((r) => r.kind === "external").map((r) => r.id));
  const houseStays = stays.filter((s) => s.roomId == null || !externalRoomIds.has(s.roomId));
  const today = dayKey(now, tz);
  const weekEnd = shiftDayKey(today, 7);
  const byChore = new Map<number, CompletionRow[]>();
  for (const c of completions) byChore.set(c.choreId, [...(byChore.get(c.choreId) ?? []), c]);
  const states: ChoreState[] = chores.map((chore) => {
    const comps = byChore.get(chore.id) ?? [];
    const due = nextDue(chore, comps, now, tz);
    const g = guestConflict(chore, due.dueDay, houseStays, tz);
    return { chore, completions: comps, due, conflict: g.conflict ? { suggestedDay: g.suggestedDay } : null };
  });
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  const deps: Dep[] = depRows.map((d) => ({ choreId: d.choreId, itemId: d.itemId, dependsOnChoreId: d.dependsOnChoreId, dependsOnItemId: d.dependsOnItemId }));
  const depInfo = new Map<number, DepChoreInfo>(states.map((s) => [s.chore.id, {
    id: s.chore.id, title: s.chore.title, roomName: s.chore.roomId ? (roomName.get(s.chore.roomId) ?? null) : null, state: s.due.state, dueDay: s.due.dueDay,
    checklist: s.chore.checklist, doneIds: progress.filter((p) => p.choreId === s.chore.id && p.occurrenceKey === s.due.dueDay).map((p) => p.itemId),
  }]));
  const depNotes = computeNotes(deps, depInfo);
  const items: TodoItem[] = [];
  for (const s of states) {
    if (!s.due.dueDay || s.due.state === "snoozed" || s.due.state === "inactive" || s.due.state === "done") continue;
    if (s.due.dueDay > weekEnd) continue;
    items.push({
      key: `chore-${s.chore.id}`, kind: "chore", id: s.chore.id, title: s.chore.title, area: (s.chore.roomId ? (roomName.get(s.chore.roomId) ?? null) : null) ?? s.chore.area,
      minutes: s.chore.estimatedMinutes, assigneeId: s.chore.assigneeUserId, dueDay: s.due.dueDay, group: groupOf(s.due.state), overdueDays: s.due.overdueDays,
      conflict: s.conflict, canSkip: s.chore.scheduleType === "fixed", category: s.chore.category, urgent: false,
      checklist: s.chore.checklist, doneIds: progress.filter((p) => p.choreId === s.chore.id && p.occurrenceKey === s.due.dueDay).map((p) => p.itemId),
      doneBy: Object.fromEntries(progress.filter((p) => p.choreId === s.chore.id && p.occurrenceKey === s.due.dueDay).map((p) => [p.itemId, (userName.get(p.creditedUserId ?? p.doneById ?? 0) ?? "?").trim()[0]?.toUpperCase() ?? "?"])),
      itemValues: modeOf(settings) === "per_item" ? Object.fromEntries(s.chore.checklist.map((c) => [c.id, itemValue(settings, s.chore, c)])) : {},
      itemPaid: Object.fromEntries(progress.filter((p) => p.choreId === s.chore.id && p.occurrenceKey === s.due.dueDay).flatMap((p) => {
        const rows = itemLedger.filter((l) => l.sourceId === p.id);
        return rows.length ? [[p.itemId, rows.reduce((n, l) => n + l.delta, 0)] as [string, number]] : [];
      })),
      worth: choreTotal(settings, { points: s.chore.points, pointsPerItem: s.chore.pointsPerItem, checklistLength: s.chore.checklist.length, checklist: s.chore.checklist }),
      dep: depNotes.get(s.chore.id) ?? emptyNotes(),
      points: donePoints(settings, { points: s.chore.points, pointsPerItem: s.chore.pointsPerItem, checklistLength: s.chore.checklist.length, checklist: s.chore.checklist }, progress.filter((p) => p.choreId === s.chore.id && p.occurrenceKey === s.due.dueDay && s.chore.checklist.some((c) => c.id === p.itemId)).map((p) => p.itemId)),
    });
  }
  for (const t of tasks) {
    const day = dayKey(t.dueAt, tz);
    if (day > weekEnd) continue;
    items.push({
      key: `task-${t.id}`, kind: "cleaning", id: t.id, title: t.title, area: t.roomId ? (roomName.get(t.roomId) ?? null) : null, minutes: null, assigneeId: null,
      dueDay: day, group: day < today ? "overdue" : day === today ? "today" : "week", overdueDays: day < today ? Math.round((Date.parse(today) - Date.parse(day)) / 86400_000) : 0,
      conflict: null, canSkip: false, category: "guest cleaning", urgent: t.urgent, checklist: [], itemValues: {}, itemPaid: {}, worth: null, doneIds: [], doneBy: {}, points: cleaningPoints(settings, t.kind),
      dep: emptyNotes(), tag: CLEANING_TAG[t.kind] ?? "Guest cleaning", guestName: t.stayId ? (guestOfStay.get(t.stayId) ?? null) : null,
    });
  }
  items.sort((a, b) => a.dueDay.localeCompare(b.dueDay) || Number(b.urgent) - Number(a.urgent) || a.title.localeCompare(b.title));
  const ordered = orderByDeps(items, deps, (d) => !!pendingOf(d, depInfo));
  const spaces = rooms.filter((r) => r.kind === "space");
  return { tz, today, spaces, weekEnd, chores, completions, states, items: ordered, doneTasks, progress, itemLedger, rooms, users, deps, depInfo, admins: users.filter((u) => u.role === "admin" && !u.disabled), stays, settings };
}

export const CLEANING_TAG: Record<string, string> = { turnover: "Guest turnover", pre_arrival_reset: "Pre-arrival reset", post_event: "Post-event", laundry: "Guest laundry", restock: "Restock", custom: "Cleaning" };
const groupOf = (s: DueState): TodoGroup => (s === "overdue" ? "overdue" : s === "today" ? "today" : "week");
