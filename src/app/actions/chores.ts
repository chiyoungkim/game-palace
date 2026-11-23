"use server";

import { calendarTouched } from "@/lib/gcal-sync";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/authz";
import { nextDue } from "@/lib/chores";
import { ensureSettings } from "@/lib/data";
import { checkbox, formObject, idField, localDate, optInt, optStr, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { autoCompleteOccurrence, lastTick, reopenAutoCompleted } from "@/lib/chore-auto";
import { copyChecklist, normalizeChecklist, newItemId, withRoomItems } from "@/lib/chore-checklist";
import { guessSpaceType, mergeChecklist, parseChoreText, planImport, type ImportWarning, type ParseOptions, type PlanOptions, type ProposedChore } from "@/lib/chore-import";
import { findCycle, parseDepTarget, type Dep } from "@/lib/chore-deps";
import { dayKey, parseLocalInput, shiftDayKey } from "@/lib/time";
import { donePoints, tickPoints } from "@/lib/gpp";
import { atomically } from "@/lib/db-atomic";
import { TICK_AS_COOKIE, earn, isOptedIn, moveCredit, resolveCredit, reverseSource } from "@/lib/gpp-data";
import { cookies } from "next/headers";

const refresh = () => revalidatePath("/", "layout");
const safeJson = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    return [];
  }
};

const intList = (min: number, max: number) =>
  z.preprocess(
    (v) => [v ?? []].flat().map(Number).filter((n) => Number.isInteger(n) && n >= min && n <= max),
    z.array(z.number()),
  );

const choreForm = z.object({
  id: idField,
  title: reqStr("Title"),
  description: optStr,
  area: optStr,
  roomId: idField,
  category: z.enum(["cleaning", "maintenance", "seasonal", "yard", "other"]).default("cleaning"),
  assigneeUserId: idField,
  scheduleType: z.enum(["fixed", "after_completion", "one_off"]),
  recurrence: z.enum(["daily", "weekly", "every_n_weeks", "monthly_by_date", "monthly_by_weekday", "every_n_months", "yearly"]).optional(),
  weekdays: intList(0, 6),
  intervalCount: optInt,
  intervalUnit: z.enum(["days", "weeks", "months"]).optional(),
  dayOfMonth: optInt,
  weekOfMonth: optInt,
  monthOfYear: optInt,
  startDate: localDate,
  dueDate: localDate,
  activeMonths: intList(1, 12),
  estimatedMinutes: optInt,
  points: optInt,
  pointsPerItem: optInt,
  avoidWhenGuests: checkbox,
  active: checkbox,
  notes: optStr,
  checklist: optStr,
  deps: optStr,
  applyMode: z.enum(["", "one", "each"]).default(""),
  spaceIds: intList(1, 1_000_000),
  repeat: checkbox,
});

/**
 * Parse the posted "Do after…" picks ([{itemId, target}]) for the chore being saved and refuse anything unknown, self-referencing or looping.
 * `choreId` is null for a new chore; `items` are the chore's checklist item ids as they will be saved.
 */
async function resolveDeps(raw: string, choreId: number | null, itemIds: string[], items: { id: string; text: string }[], title: string): Promise<{ deps: { itemId: string | null; dependsOnChoreId: number; dependsOnItemId: string | null }[] } | { error: string }> {
  const list = safeJson(raw);
  if (!Array.isArray(list)) return { deps: [] };
  const db = await getDb();
  const all = await db.select({ id: schema.chores.id, title: schema.chores.title, checklist: schema.chores.checklist }).from(schema.chores);
  const byId = new Map(all.map((c) => [c.id, c]));
  const mine = new Set(itemIds);
  const out: { itemId: string | null; dependsOnChoreId: number; dependsOnItemId: string | null }[] = [];
  for (const r of list as { itemId?: unknown; target?: unknown }[]) {
    const t = typeof r?.target === "string" ? parseDepTarget(r.target) : null;
    const itemId = typeof r?.itemId === "string" ? r.itemId : null;
    if (!t) continue;
    if (itemId && !mine.has(itemId)) continue; // that item was deleted in this edit
    const target = byId.get(t.dependsOnChoreId);
    if (!target) return { error: "One of the \"Do after\" choices no longer exists. Remove it and try again." };
    if (choreId != null && t.dependsOnChoreId === choreId) return { error: "A chore cannot be done after itself or its own items." };
    if (t.dependsOnItemId && !target.checklist.some((i) => i.id === t.dependsOnItemId)) return { error: `"${target.title}" no longer has that checklist item.` };
    if (!out.some((o) => o.itemId === itemId && o.dependsOnChoreId === t.dependsOnChoreId && o.dependsOnItemId === t.dependsOnItemId)) out.push({ itemId, dependsOnChoreId: t.dependsOnChoreId, dependsOnItemId: t.dependsOnItemId });
  }
  // everyone else's saved dependencies, plus these
  const SELF = choreId ?? -1;
  const existing = (await db.select().from(schema.choreDependencies)).filter((e) => e.choreId !== SELF);
  const deps: Dep[] = [...existing.map((e) => ({ choreId: e.choreId, itemId: e.itemId, dependsOnChoreId: e.dependsOnChoreId, dependsOnItemId: e.dependsOnItemId })), ...out.map((o) => ({ choreId: SELF, ...o }))];
  const loop = findCycle(deps, (id) => (id === SELF ? [...mine] : (byId.get(id)?.checklist.map((i) => i.id) ?? [])));
  if (loop) {
    const name = (n: string) => {
      const [k, c, i] = n.split(":");
      const ch = Number(c) === SELF ? title : (byId.get(Number(c))?.title ?? "a chore");
      const it = k === "I" ? (Number(c) === SELF ? items : (byId.get(Number(c))?.checklist ?? [])).find((x) => x.id === i)?.text : null;
      return it ? `${ch} › ${it}` : ch;
    };
    return { error: `That would make a loop: ${name(loop)} would end up waiting on itself. Remove one of the "Do after" links.` };
  }
  return { deps: out };
}

export async function saveChore(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(choreForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const db = await getDb();
  if (d.assigneeUserId) {
    const u = (await db.select().from(schema.users).where(eq(schema.users.id, d.assigneeUserId)))[0];
    if (!u || u.role !== "admin" || u.disabled) return { error: "Choose an admin as the assignee, or leave it as anyone." };
  }
  const v = {
    title: d.title, description: d.description, area: d.area, roomId: d.roomId, category: d.category, assigneeUserId: d.assigneeUserId,
    scheduleType: d.scheduleType, recurrence: null as (typeof d)["recurrence"] | null, weekdays: [] as number[], intervalCount: null as number | null,
    intervalUnit: null as (typeof d)["intervalUnit"] | null, dayOfMonth: null as number | null, weekOfMonth: null as number | null,
    monthOfYear: null as number | null, startDate: null as string | null, dueDate: null as string | null,
    activeMonths: [...new Set(d.activeMonths)].sort((a, b) => a - b), estimatedMinutes: d.estimatedMinutes && d.estimatedMinutes > 0 ? d.estimatedMinutes : null,
    points: d.points != null && d.points >= 0 && d.points <= 10000 ? d.points : null, pointsPerItem: d.pointsPerItem != null && d.pointsPerItem >= 0 && d.pointsPerItem <= 10000 ? d.pointsPerItem : null,
    avoidWhenGuests: d.avoidWhenGuests, active: d.active, notes: d.notes,
    checklist: normalizeChecklist(d.checklist ? safeJson(d.checklist) : []),
  };
  const posInt = (n: number | null, label: string, max = 1000) => (n && n >= 1 && n <= max ? n : (() => { throw new Error(`${label} must be between 1 and ${max}.`); })());
  try {
    if (d.scheduleType === "one_off") {
      if (!d.dueDate) return { error: "Choose the date this should be done by." };
      v.dueDate = d.dueDate;
    } else if (d.scheduleType === "after_completion") {
      v.intervalCount = posInt(d.intervalCount, "Interval");
      v.intervalUnit = d.intervalUnit ?? "days";
    } else {
      if (!d.recurrence) return { error: "Choose how often this repeats." };
      v.recurrence = d.recurrence;
      switch (d.recurrence) {
        case "weekly":
          v.weekdays = [...new Set(d.weekdays)].sort();
          if (v.weekdays.length === 0) return { error: "Pick at least one day of the week." };
          break;
        case "every_n_weeks":
          v.intervalCount = posInt(d.intervalCount, "Number of weeks", 52);
          v.weekdays = [...new Set(d.weekdays)].sort().slice(0, 1);
          if (v.weekdays.length === 0) return { error: "Pick the day of the week." };
          v.startDate = d.startDate ?? dayKey(new Date(), (await ensureSettings()).timezone);
          break;
        case "monthly_by_date":
          v.dayOfMonth = posInt(d.dayOfMonth, "Day of month", 31);
          break;
        case "monthly_by_weekday":
          v.weekOfMonth = posInt(d.weekOfMonth, "Which week", 5);
          v.weekdays = [...new Set(d.weekdays)].sort().slice(0, 1);
          if (v.weekdays.length === 0) return { error: "Pick the day of the week." };
          break;
        case "every_n_months":
          v.intervalCount = posInt(d.intervalCount, "Number of months", 60);
          v.startDate = d.startDate ?? dayKey(new Date(), (await ensureSettings()).timezone);
          break;
        case "yearly":
          v.monthOfYear = posInt(d.monthOfYear, "Month", 12);
          v.dayOfMonth = posInt(d.dayOfMonth, "Day", 31);
          break;
      }
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Invalid schedule." };
  }
  if (v.roomId != null) {
    const room = (await db.select({ kind: schema.rooms.kind }).from(schema.rooms).where(eq(schema.rooms.id, v.roomId)))[0];
    if (!room || room.kind === "external") return { error: "Pick a space or a room in the house." };
  }
  // several rooms ticked: one chore with a checklist section per room, or (new chores only) a separate chore per room
  let picked: { id: number; name: string }[] = [];
  if (d.applyMode && d.spaceIds.length > 1) {
    const found = await db.select({ id: schema.rooms.id, name: schema.rooms.name }).from(schema.rooms).where(and(inArray(schema.rooms.id, d.spaceIds), inArray(schema.rooms.kind, ["space", "house"])));
    picked = d.spaceIds.map((id) => found.find((p) => p.id === id)).filter((p): p is { id: number; name: string } => !!p);
  }
  if (picked.length > 1 && (d.applyMode === "one" || d.id)) {
    v.roomId = null;
    v.checklist = withRoomItems(v.checklist, picked, d.repeat);
  }
  // "Do after…": validate the picks and refuse loops before anything is written
  let newDeps: { itemId: string | null; dependsOnChoreId: number; dependsOnItemId: string | null }[] | null = null;
  if (d.deps != null) {
    const r = await resolveDeps(d.deps, d.id ?? null, v.checklist.map((i) => i.id), v.checklist.map((i) => ({ id: i.id, text: i.text })), v.title);
    if ("error" in r) return { error: r.error };
    newDeps = r.deps;
  }
  const saveDeps = async (choreId: number, itemsKept: Set<string>, chorLevelOnly = false) => {
    if (!newDeps) return;
    await db.delete(schema.choreDependencies).where(eq(schema.choreDependencies.choreId, choreId));
    const rows = newDeps.filter((x) => (x.itemId == null || (!chorLevelOnly && itemsKept.has(x.itemId)))).map((x) => ({ choreId, itemId: chorLevelOnly ? null : x.itemId, dependsOnChoreId: x.dependsOnChoreId, dependsOnItemId: x.dependsOnItemId }));
    if (rows.length) await db.insert(schema.choreDependencies).values(rows);
  };
  if (d.id) {
    await db.update(schema.chores).set(v).where(eq(schema.chores.id, d.id));
    await saveDeps(d.id, new Set(v.checklist.map((i) => i.id)));
  } else if (picked.length > 1 && d.applyMode === "each") {
    const made = await db.insert(schema.chores).values(picked.map((p) => ({ ...v, roomId: p.id, title: `${p.name} — ${v.title}`, checklist: copyChecklist(v.checklist, null) }))).returning({ id: schema.chores.id });
    for (const m of made) await saveDeps(m.id, new Set(), true);
    await calendarTouched("chores");
    refresh();
    return { ok: true, message: `${picked.length} chores created.` };
  } else {
    const [row] = await db.insert(schema.chores).values(v).returning({ id: schema.chores.id });
    await saveDeps(row.id, new Set(v.checklist.map((i) => i.id)));
  }
  await calendarTouched("chores");
  refresh();
  return { ok: true, message: "Chore saved." };
}

export async function deleteChore(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.chores).where(eq(schema.chores.id, parsed.data.id as number));
  await calendarTouched("chores");
  refresh();
}

const decimal = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v.replace(/[$,\s]/g, "")) : null),
  z.number().min(0).max(1_000_000).nullable(),
);

/** One-tap "Done", with an optional note and cost. `forDate` is the scheduled day being completed (lets you finish early). */
export async function completeChore(fd: FormData) {
  await requireAdmin();
  const me = await getCurrentUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), note: optStr, cost: decimal, forDate: localDate, markAll: checkbox, credit: optStr }), fd);
  if (!parsed.ok) return;
  const d = parsed.data;
  const db = await getDb();
  const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, d.id as number)))[0];
  if (!chore) return;
  // who gets the points: the dropdown ("none" = no one); without it, the signed-in admin
  const creditTo = resolveCredit(d.credit, (await cookies()).get(TICK_AS_COOKIE)?.value, me?.id ?? null);
  const creditedUserId = (await isOptedIn(creditTo)) ? creditTo : null;
  const settings = await ensureSettings();
  let tickedIds: string[] = [];
  if (d.forDate && chore.checklist.length > 0) {
    const have = await db.select({ itemId: schema.choreChecklistProgress.itemId }).from(schema.choreChecklistProgress).where(and(eq(schema.choreChecklistProgress.choreId, chore.id), eq(schema.choreChecklistProgress.occurrenceKey, d.forDate)));
    const ids = new Set(chore.checklist.map((i) => i.id));
    tickedIds = have.filter((h) => ids.has(h.itemId)).map((h) => h.itemId);
  }
  // the items still open are paid at their value right now (items ticked earlier were paid when they were ticked)
  const points = donePoints(settings, { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length, checklist: chore.checklist }, tickedIds);
  if (d.markAll && chore.checklist.length > 0 && d.forDate) {
    // "Mark all done?": tick whatever is still open for this occurrence so the record is complete
    await db.insert(schema.choreChecklistProgress).values(chore.checklist.map((i) => ({ choreId: chore.id, occurrenceKey: d.forDate as string, itemId: i.id, doneById: me?.id ?? null }))).onConflictDoNothing();
  }
  const [comp] = await db.insert(schema.choreCompletions).values({
    choreId: chore.id,
    doneByUserId: me?.id ?? null,
    note: d.note,
    cost: d.cost == null ? null : d.cost.toFixed(2),
    forDate: d.forDate,
    creditedUserId,
    pointsAwarded: points,
  }).returning({ id: schema.choreCompletions.id });
  await earn({ userId: creditedUserId, points, sourceType: "chore_completion", sourceId: comp.id, createdById: me?.id ?? null });
  // finishing it ends any snooze
  await db.update(schema.chores).set({ snoozedUntil: null }).where(eq(schema.chores.id, chore.id));
  await calendarTouched("chores");
  refresh();
}

/** Skip this time (fixed schedules only): the scheduled day counts as handled, nothing is logged as work or cost. */
export async function skipChore(fd: FormData) {
  await requireAdmin();
  const me = await getCurrentUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, parsed.data.id as number)))[0];
  if (!chore || chore.scheduleType !== "fixed") return;
  const { timezone } = await ensureSettings();
  const completions = await db.select().from(schema.choreCompletions).where(eq(schema.choreCompletions.choreId, chore.id));
  const due = nextDue({ ...chore, weekdays: chore.weekdays, activeMonths: chore.activeMonths }, completions, new Date(), timezone);
  if (!due.dueDay) return;
  await db.insert(schema.choreCompletions).values({ choreId: chore.id, doneByUserId: me?.id ?? null, skipped: true, forDate: due.dueDay, note: "Skipped" });
  await db.update(schema.chores).set({ snoozedUntil: null }).where(eq(schema.chores.id, chore.id));
  await calendarTouched("chores");
  refresh();
}

/** Snooze: "1d", "1w" or an explicit date (yyyy-MM-dd). */
export async function snoozeChore(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), preset: z.enum(["1d", "1w", "date"]), until: localDate }), fd);
  if (!parsed.ok) return;
  const { timezone } = await ensureSettings();
  const today = dayKey(new Date(), timezone);
  const untilDay = parsed.data.preset === "1d" ? shiftDayKey(today, 1) : parsed.data.preset === "1w" ? shiftDayKey(today, 7) : parsed.data.until;
  if (!untilDay || untilDay <= today) return;
  const db = await getDb();
  await db.update(schema.chores).set({ snoozedUntil: parseLocalInput(untilDay, timezone) }).where(eq(schema.chores.id, parsed.data.id as number));
  await calendarTouched("chores");
  refresh();
}

export async function unsnoozeChore(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.update(schema.chores).set({ snoozedUntil: null }).where(eq(schema.chores.id, parsed.data.id as number));
  await calendarTouched("chores");
  refresh();
}

/** Remove a history entry (e.g. tapped Done by mistake). */
export async function deleteChoreCompletion(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const me = await getCurrentUser();
  const comp = (await db.select().from(schema.choreCompletions).where(eq(schema.choreCompletions.id, parsed.data.id as number)))[0];
  if (comp?.autoCompleted && comp.forDate) {
    // removing an automatic completion unticks the item that finished the list, otherwise it would simply complete again
    const ticks = await db.select().from(schema.choreChecklistProgress).where(and(eq(schema.choreChecklistProgress.choreId, comp.choreId), eq(schema.choreChecklistProgress.occurrenceKey, comp.forDate)));
    const last = lastTick(ticks);
    if (last) {
      await db.delete(schema.choreChecklistProgress).where(eq(schema.choreChecklistProgress.id, last.id));
      await reverseSource("checklist_item", last.id, me?.id ?? null, "Item unticked");
    }
  }
  await reverseSource("chore_completion", parsed.data.id as number, me?.id ?? null, "Completion removed");
  await db.delete(schema.choreCompletions).where(and(eq(schema.choreCompletions.id, parsed.data.id as number)));
  await calendarTouched("chores");
  refresh();
}

/** Calendar-feed setting. */
export async function setIncludeChoresInCalendar(fd: FormData) {
  await requireAdmin();
  const s = await ensureSettings();
  const on = formObject(fd).include === "on";
  const db = await getDb();
  await db.update(schema.settings).set({ includeChoresInCalendar: on }).where(eq(schema.settings.id, s.id));
  refresh();
}

/** Tick or untick one checklist item for ONE occurrence (its due date). */
export async function toggleChoreItem(fd: FormData) {
  await requireAdmin();
  const me = await getCurrentUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), occurrence: localDate, itemId: reqStr("Item"), credit: optStr }), fd);
  if (!parsed.ok || !parsed.data.occurrence) return;
  const db = await getDb();
  const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, parsed.data.id as number)))[0];
  if (!chore || !chore.checklist.some((i) => i.id === parsed.data.itemId)) return;
  const key = { choreId: chore.id, occurrenceKey: parsed.data.occurrence, itemId: parsed.data.itemId };
  const existing = await db.select({ id: schema.choreChecklistProgress.id }).from(schema.choreChecklistProgress).where(and(eq(schema.choreChecklistProgress.choreId, key.choreId), eq(schema.choreChecklistProgress.occurrenceKey, key.occurrenceKey), eq(schema.choreChecklistProgress.itemId, key.itemId)));
  if (existing.length) {
    await db.delete(schema.choreChecklistProgress).where(eq(schema.choreChecklistProgress.id, existing[0].id));
    await reverseSource("checklist_item", existing[0].id, me?.id ?? null, "Item unticked");
    await reopenAutoCompleted(chore.id, key.occurrenceKey, me?.id ?? null); // an auto-completed occurrence is open again
  } else {
    // each tick credits the person who ticked it: the signed-in admin, or whoever "Ticking as" names on a shared device
    const creditTo = resolveCredit(parsed.data.credit, (await cookies()).get(TICK_AS_COOKIE)?.value, me?.id ?? null);
    const creditedUserId = (await isOptedIn(creditTo)) ? creditTo : null;
    const [row] = await db.insert(schema.choreChecklistProgress).values({ ...key, doneById: me?.id ?? null, creditedUserId }).onConflictDoNothing().returning({ id: schema.choreChecklistProgress.id });
    if (row) {
      const settings = await ensureSettings();
      await earn({ userId: creditedUserId, points: tickPoints(settings, { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length }, chore.checklist.find((i) => i.id === parsed.data.itemId)), sourceType: "checklist_item", sourceId: row.id, createdById: me?.id ?? null });
    }
    // that tick may have finished the list: record the completion, credited to whoever ticked last
    if (row) await autoCompleteOccurrence(chore, key.occurrenceKey, { credit: { userId: creditedUserId }, createdById: me?.id ?? null });
  }
  refresh();
}

/**
 * The "Create spaces from areas" helper: one space per distinct legacy area text (reusing a space of the same name),
 * and the chores that used that text move to the space. Only runs when an admin confirms it.
 */
export async function createSpacesFromAreas(fd: FormData): Promise<void> {
  await requireAdmin();
  if (fd.get("confirm") !== "yes") return;
  const db = await getDb();
  const legacy = await db.select().from(schema.chores).where(and(isNull(schema.chores.roomId), sql`${schema.chores.area} is not null`));
  const names = [...new Map(legacy.filter((c) => c.area?.trim()).map((c) => [c.area!.trim().toLowerCase(), c.area!.trim()])).entries()];
  if (names.length === 0) return;
  const rooms = await db.select().from(schema.rooms).orderBy(asc(schema.rooms.sortOrder));
  let order = rooms.reduce((m, r) => Math.max(m, r.sortOrder), 0);
  for (const [lower, name] of names) {
    let space = rooms.find((r) => r.kind === "space" && r.name.trim().toLowerCase() === lower);
    if (!space) {
      [space] = await db.insert(schema.rooms).values({ name, kind: "space", sleeps: null, spaceType: guessSpaceType(name), sortOrder: ++order }).returning();
    }
    for (const c of legacy.filter((x) => x.area?.trim().toLowerCase() === lower)) await db.update(schema.chores).set({ roomId: space.id, area: null }).where(eq(schema.chores.id, c.id));
  }
  refresh();
}

/* ---------------- bulk import ---------------- */

const importOpts = z.object({
  onePerTask: z.boolean().default(false),
  everyRoomSpaceIds: z.array(z.number().int().positive()).max(200).optional(),
  defaultFrequency: z.string().max(60).default("weekly"),
});
type ImportOpts = z.infer<typeof importOpts>;

async function planFor(text: string, opts: ImportOpts) {
  const db = await getDb();
  const [rooms, chores] = await Promise.all([db.select().from(schema.rooms), db.select().from(schema.chores)]);
  const parseOpts: ParseOptions = { defaultFrequency: opts.defaultFrequency };
  const planOpts: PlanOptions = { onePerTask: opts.onePerTask, everyRoomSpaceIds: opts.everyRoomSpaceIds };
  const plan = planImport(parseChoreText(text, parseOpts), rooms.map((r) => ({ id: r.id, name: r.name, kind: r.kind })), chores.map((c) => ({ id: c.id, title: c.title, roomId: c.roomId, checklist: c.checklist })), planOpts);
  return { plan, rooms, chores };
}

export interface ImportPreview {
  chores: ProposedChore[];
  newSpaces: string[];
  warnings: ImportWarning[];
  spaces: { id: number; name: string }[];
  admins: { id: number; name: string }[];
}

/** Dry run: what the pasted text would create. Nothing is written. */
export async function previewChoreImport(text: string, rawOpts: unknown): Promise<ActionState> {
  await requireAdmin();
  const opts = importOpts.safeParse(rawOpts ?? {});
  if (!opts.success) return { error: "Invalid options." };
  if (typeof text !== "string" || text.length > 60_000) return { error: "That is too much text at once (60,000 characters max)." };
  if (!text.trim()) return { error: "Paste some chores first." };
  const { plan, rooms } = await planFor(text, opts.data);
  const db = await getDb();
  const admins = (await db.select({ id: schema.users.id, name: schema.users.name, role: schema.users.role, disabled: schema.users.disabled }).from(schema.users)).filter((u) => u.role === "admin" && !u.disabled);
  const data: ImportPreview = { ...plan, spaces: rooms.filter((r) => r.kind === "space").map((r) => ({ id: r.id, name: r.name })), admins: admins.map((a) => ({ id: a.id, name: a.name })) };
  return { ok: true, data };
}

const edit = z.object({ title: z.string().trim().min(1).max(160).optional(), skip: z.boolean().optional(), avoidWhenGuests: z.boolean().optional(), assigneeUserId: z.number().int().positive().nullable().optional(), dup: z.enum(["skip", "merge"]).optional() });
const commitInput = z.object({ opts: importOpts, edits: z.record(z.string(), edit).default({}), defaultAssigneeId: z.number().int().positive().nullable().default(null), avoidWhenGuests: z.boolean().default(false) });

/** Create what the preview showed, minus un-ticked rows. One atomic write; re-importing the same text creates nothing new. */
export async function commitChoreImport(text: string, rawInput: unknown): Promise<ActionState> {
  await requireAdmin();
  const input = commitInput.safeParse(rawInput ?? {});
  if (!input.success) return { error: "Invalid import options." };
  if (typeof text !== "string" || text.length > 60_000 || !text.trim()) return { error: "Paste some chores first." };
  const { opts, edits } = input.data;
  const { plan, rooms, chores: existingChores } = await planFor(text, opts);
  const db = await getDb();
  const settings = await ensureSettings();
  const today = dayKey(new Date(), settings.timezone);
  const admins = (await db.select().from(schema.users)).filter((u) => u.role === "admin" && !u.disabled);
  const adminIds = new Set(admins.map((a) => a.id));
  const byName = (n?: string) => (n ? admins.find((a) => a.name.toLowerCase().startsWith(n.toLowerCase().trim()))?.id ?? null : null);
  const defaultAssignee = input.data.defaultAssigneeId && adminIds.has(input.data.defaultAssigneeId) ? input.data.defaultAssigneeId : null;

  type Create = { p: ProposedChore; title: string; assignee: number | null; avoid: boolean };
  const creates: Create[] = [];
  const merges: { choreId: number; items: { text: string; spaceId?: number | null; points?: number | null }[] }[] = [];
  let skipped = 0;
  const titlesTaken = new Set<string>();
  for (const p of plan.chores) {
    const e = edits[p.key] ?? {};
    if (e.skip) continue;
    const title = e.title ?? p.title;
    const dupe = existingChores.find((c) => !p.space.isNew && (c.roomId ?? null) === p.space.id && c.title.trim().toLowerCase() === title.trim().toLowerCase());
    if (dupe) {
      if ((e.dup ?? "skip") === "merge") merges.push({ choreId: dupe.id, items: p.checklist });
      else skipped++;
      continue;
    }
    const sig = `${p.space.id ?? p.space.name}|${title.toLowerCase()}`;
    if (titlesTaken.has(sig)) { skipped++; continue; }
    titlesTaken.add(sig);
    const assignee = e.assigneeUserId !== undefined ? (e.assigneeUserId && adminIds.has(e.assigneeUserId) ? e.assigneeUserId : null) : (byName(p.assignee) ?? defaultAssignee);
    creates.push({ p, title, assignee, avoid: e.avoidWhenGuests ?? input.data.avoidWhenGuests });
  }
  const makeSpaces = plan.newSpaces.filter((n) => creates.some((c) => c.p.space.isNew && c.p.space.name === n));
  let order = rooms.reduce((m, r) => Math.max(m, r.sortOrder), 0);
  const spaceRows = makeSpaces.map((name) => ({ name, kind: "space" as const, sleeps: null, spaceType: guessSpaceType(name), sortOrder: ++order }));
  const spaceIdFor = (name: string) => sql<number>`(select id from rooms where kind = 'space' and lower(name) = ${name.toLowerCase()} order by id desc limit 1)`;
  const mergeUpdates = merges.map((m) => {
    const current = existingChores.find((c) => c.id === m.choreId)!;
    return { id: m.choreId, checklist: mergeChecklist(current.checklist, m.items, (i) => ({ id: newItemId(), text: i.text, ...(i.spaceId ? { spaceId: i.spaceId } : {}), ...(i.points != null ? { points: i.points } : {}) })) };
  });
  const builtItems = new Map(creates.map((c) => [c.p.key, c.p.checklist.map((i) => ({ id: newItemId(), text: i.text, ...(i.spaceId ? { spaceId: i.spaceId } : {}), ...(i.points != null ? { points: i.points } : {}) }))]));
  const needsStart = (r: ProposedChore["schedule"]) => r.recurrence === "every_n_weeks" || r.recurrence === "every_n_months";
  try {
    await atomically(db, (d) => [
      ...(spaceRows.length ? [d.insert(schema.rooms).values(spaceRows)] : []),
      ...(creates.length
        ? [
            d.insert(schema.chores).values(
              creates.map(({ p, title, assignee, avoid }) => ({
                title,
                roomId: p.space.isNew ? spaceIdFor(p.space.name) : p.space.id,
                category: p.category,
                assigneeUserId: assignee,
                scheduleType: p.schedule.scheduleType,
                recurrence: p.schedule.recurrence,
                weekdays: p.schedule.weekdays,
                intervalCount: p.schedule.intervalCount,
                intervalUnit: p.schedule.intervalUnit,
                dayOfMonth: p.schedule.dayOfMonth,
                weekOfMonth: p.schedule.weekOfMonth,
                monthOfYear: p.schedule.monthOfYear,
                startDate: needsStart(p.schedule) ? today : null,
                activeMonths: p.schedule.activeMonths,
                estimatedMinutes: p.minutes ?? null,
                avoidWhenGuests: avoid,
                notes: p.notes ?? null,
                checklist: builtItems.get(p.key) ?? [],
                points: p.checklist.length === 0 ? p.points ?? null : null,
              })),
            ),
          ]
        : []),
      ...mergeUpdates.map((m) => d.update(schema.chores).set({ checklist: m.checklist }).where(eq(schema.chores.id, m.id))),
    ]);
  } catch (e) {
    return { error: `Nothing was imported: ${e instanceof Error ? e.message : "database error"}` };
  }
  // "(after: …)" links, now that the new chores have ids
  let linked = 0, loops = 0;
  if (creates.some((c) => c.p.after || c.p.checklist.some((i) => i.after))) {
    const r = await linkImportedDeps(creates, builtItems);
    linked = r.linked; loops = r.loops;
  }
  await calendarTouched("chores");
  refresh();
  const parts = [`Created ${creates.length} chore${creates.length === 1 ? "" : "s"}`, spaceRows.length ? `${spaceRows.length} new space${spaceRows.length === 1 ? "" : "s"}` : null, mergeUpdates.length ? `merged into ${mergeUpdates.length} existing` : null, skipped ? `skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}` : null, linked ? `${linked} "do after" link${linked === 1 ? "" : "s"}` : null, loops ? `ignored ${loops} "after" link${loops === 1 ? "" : "s"} that would loop` : null].filter(Boolean);
  return { ok: true, message: parts.join(", ") + "." };
}

/** Create the dependency rows for imported "(after: …)" tasks. A link that would make a loop is skipped and counted. */
async function linkImportedDeps(
  creates: { p: ProposedChore; title: string }[],
  builtItems: Map<string, { id: string; text: string }[]>,
): Promise<{ linked: number; loops: number }> {
  const db = await getDb();
  const all = await db.select({ id: schema.chores.id, title: schema.chores.title, roomId: schema.chores.roomId, checklist: schema.chores.checklist }).from(schema.chores).orderBy(desc(schema.chores.id));
  const idOfKey = new Map<string, number>();
  for (const c of creates) {
    const found = all.find((r) => r.title.toLowerCase() === c.title.toLowerCase() && (c.p.space.isNew ? true : (r.roomId ?? null) === c.p.space.id));
    if (found) idOfKey.set(c.p.key, found.id);
  }
  const itemsOf = new Map(all.map((c) => [c.id, c.checklist]));
  const target = (ref: NonNullable<ProposedChore["after"]>["ref"]): { dependsOnChoreId: number; dependsOnItemId: string | null } | null => {
    if (!ref) return null;
    if (ref.type === "existing") return { dependsOnChoreId: ref.choreId, dependsOnItemId: ref.itemId ?? null };
    const id = idOfKey.get(ref.key);
    if (!id) return null; // the target row was skipped (duplicate / un-ticked)
    if (!ref.itemText) return { dependsOnChoreId: id, dependsOnItemId: null };
    const item = (itemsOf.get(id) ?? []).find((i) => i.text.toLowerCase() === ref.itemText!.toLowerCase());
    return item ? { dependsOnChoreId: id, dependsOnItemId: item.id } : null;
  };
  const have = await db.select().from(schema.choreDependencies);
  const deps: Dep[] = have.map((e) => ({ choreId: e.choreId, itemId: e.itemId, dependsOnChoreId: e.dependsOnChoreId, dependsOnItemId: e.dependsOnItemId }));
  const rows: Dep[] = [];
  let loops = 0;
  for (const c of creates) {
    const id = idOfKey.get(c.p.key);
    if (!id) continue;
    const wanted: { itemId: string | null; spec: NonNullable<ProposedChore["after"]> }[] = [];
    if (c.p.after) wanted.push({ itemId: null, spec: c.p.after });
    const built = builtItems.get(c.p.key) ?? [];
    c.p.checklist.forEach((it, i) => { if (it.after && built[i]) wanted.push({ itemId: built[i].id, spec: it.after }); });
    for (const w of wanted) {
      const t = target(w.spec.ref);
      if (!t || t.dependsOnChoreId === id) continue;
      const next: Dep = { choreId: id, itemId: w.itemId, ...t };
      if (findCycle([...deps, ...rows, next], (x) => (itemsOf.get(x) ?? []).map((i) => i.id))) { loops++; continue; }
      rows.push(next);
    }
  }
  if (rows.length) await db.insert(schema.choreDependencies).values(rows.map((r) => ({ choreId: r.choreId, itemId: r.itemId, dependsOnChoreId: r.dependsOnChoreId, dependsOnItemId: r.dependsOnItemId })));
  return { linked: rows.length, loops };
}

/** Editable turnover / pre-arrival / bathroom checklists. Empty = built-in default. */
export async function saveChecklistSettings(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const lines = (k: string) => String(fd.get(k) ?? "").split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim().slice(0, 200)).filter(Boolean).slice(0, 60);
  const val = (k: string) => { const l = lines(k); return l.length ? l : null; };
  const db = await getDb();
  const s = await ensureSettings();
  await db.update(schema.settings).set({ turnoverChecklist: val("turnover"), preArrivalChecklist: val("preArrival"), spaceTurnoverChecklist: val("space") }).where(eq(schema.settings.id, s.id));
  refresh();
  return { ok: true, message: "Checklists saved. New turnover tasks use them; existing tasks keep theirs." };
}

/** Change who one ticked checklist item was credited to: reverses the old person's points for that item and earns them for the new one. */
export async function reassignItemCredit(fd: FormData): Promise<void> {
  await requireAdmin();
  const me = await getCurrentUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), credit: optStr }), fd);
  if (!parsed.ok) return;
  const id = parsed.data.id as number;
  const to = !parsed.data.credit || parsed.data.credit === "none" ? null : Number(parsed.data.credit);
  if (to != null && !(await isOptedIn(to))) return;
  const db = await getDb();
  const row = (await db.select().from(schema.choreChecklistProgress).where(eq(schema.choreChecklistProgress.id, id)))[0];
  if (!row) return;
  const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, row.choreId)))[0];
  if (!chore) return;
  const ledger = await db.select().from(schema.gppLedger).where(and(eq(schema.gppLedger.sourceType, "checklist_item"), eq(schema.gppLedger.sourceId, id)));
  const earns = ledger.filter((l) => l.kind === "earn");
  // move what was actually paid for this tick; only fall back to the item's current value if nothing was recorded
  const points = earns.length ? earns.reduce((n, l) => Math.max(n, l.delta), 0) : tickPoints(await ensureSettings(), { points: chore.points, pointsPerItem: chore.pointsPerItem, checklistLength: chore.checklist.length }, chore.checklist.find((i) => i.id === row.itemId));
  await moveCredit({ sourceType: "checklist_item", sourceId: id, toUserId: to, points, createdById: me?.id ?? null });
  await db.update(schema.choreChecklistProgress).set({ creditedUserId: to }).where(eq(schema.choreChecklistProgress.id, id));
  refresh();
}
