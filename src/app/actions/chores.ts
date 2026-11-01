"use server";

import { calendarTouched } from "@/lib/gcal-sync";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/authz";
import { nextDue } from "@/lib/chores";
import { ensureSettings } from "@/lib/data";
import { checkbox, formObject, idField, localDate, optInt, optStr, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { dayKey, parseLocalInput, shiftDayKey } from "@/lib/time";

const refresh = () => revalidatePath("/", "layout");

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
  avoidWhenGuests: checkbox,
  active: checkbox,
  notes: optStr,
});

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
    avoidWhenGuests: d.avoidWhenGuests, active: d.active, notes: d.notes,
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
  if (d.id) {
    await db.update(schema.chores).set(v).where(eq(schema.chores.id, d.id));
  } else {
    await db.insert(schema.chores).values(v);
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
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), note: optStr, cost: decimal, forDate: localDate }), fd);
  if (!parsed.ok) return;
  const d = parsed.data;
  const db = await getDb();
  const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, d.id as number)))[0];
  if (!chore) return;
  await db.insert(schema.choreCompletions).values({
    choreId: chore.id,
    doneByUserId: me?.id ?? null,
    note: d.note,
    cost: d.cost == null ? null : d.cost.toFixed(2),
    forDate: d.forDate,
  });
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
