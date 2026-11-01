"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ensureSettings } from "@/lib/data";
import { loadEventWithOverrides, toOverride, toSeries } from "@/lib/occurrences";
import { endDateBefore, nextOccurrence } from "@/lib/recurrence";
import { idField, localDateTime, optInt, optStr, parseForm, reqStr, requireAdmin, formObject, localDate, type ActionState } from "@/lib/forms";
import { syncCleaning } from "@/lib/sync";
import { calendarTouched } from "@/lib/gcal-sync";
import { dayKey, parseLocalInput } from "@/lib/time";

const refresh = () => revalidatePath("/", "layout");

const eventForm = z.object({
  id: idField,
  title: reqStr("Title"),
  kind: z.enum(["game_night", "dnd", "party", "activity", "other"]),
  startAt: localDateTime("Start"),
  endAt: localDateTime("End"),
  expectedHeadcount: optInt,
  description: optStr,
  visibility: z.enum(["public", "private", "admins_only"]),
  recurrence: z.enum(["none", "weekly", "every_2_weeks", "monthly_by_weekday", "monthly_by_date"]).default("none"),
  endsMode: z.enum(["never", "on", "count"]).default("never"),
  recurrenceEndsOn: localDate,
  recurrenceCount: optInt,
});

export async function saveEvent(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(eventForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const { timezone } = await ensureSettings();
  const startAt = parseLocalInput(d.startAt, timezone);
  const endAt = parseLocalInput(d.endAt, timezone);
  if (endAt <= startAt) return { error: "End must be after start." };

  let endsOn: string | null = null;
  let count: number | null = null;
  if (d.recurrence !== "none") {
    if (d.endsMode === "on") {
      if (!d.recurrenceEndsOn) return { error: "Choose the date the series ends." };
      if (d.recurrenceEndsOn < dayKey(startAt, timezone)) return { error: "The end date is before the first occurrence." };
      endsOn = d.recurrenceEndsOn;
    } else if (d.endsMode === "count") {
      if (!d.recurrenceCount || d.recurrenceCount < 1 || d.recurrenceCount > 520) return { error: "Number of occurrences must be between 1 and 520." };
      count = d.recurrenceCount;
    }
  }
  const gameIds = [formObject(fd).gameIds ?? []].flat().map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const { id, endsMode, recurrenceEndsOn, recurrenceCount, ...rest } = d;
  void endsMode; void recurrenceEndsOn; void recurrenceCount;
  const values = { ...rest, startAt, endAt, recurrenceEndsOn: endsOn, recurrenceCount: count };
  const db = await getDb();
  let eventId = id;
  if (eventId) {
    const prev = (await db.select().from(schema.events).where(eq(schema.events.id, eventId)))[0];
    if (!prev) return { error: "Event not found." };
    await db.update(schema.events).set(values).where(eq(schema.events.id, eventId));
    // Per-occurrence exceptions are keyed to the old schedule; if the schedule itself changed they would no longer line up.
    const scheduleChanged =
      prev.startAt.getTime() !== startAt.getTime() || prev.endAt.getTime() !== endAt.getTime() || prev.recurrence !== d.recurrence;
    if (scheduleChanged) await db.delete(schema.eventOccurrenceOverrides).where(eq(schema.eventOccurrenceOverrides.eventId, eventId));
  } else {
    const [row] = await db.insert(schema.events).values({ ...values, status: "confirmed" }).returning({ id: schema.events.id });
    eventId = row.id;
  }
  await db.delete(schema.eventGames).where(eq(schema.eventGames.eventId, eventId));
  if (gameIds.length) await db.insert(schema.eventGames).values([...new Set(gameIds)].map((gameId) => ({ eventId: eventId as number, gameId })));
  await syncCleaning();
  await calendarTouched("events");
  refresh();
  redirect("/events");
}

export async function setEventStatus(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(
    z.object({ id: idField.refine((v) => v != null), status: z.enum(["proposed", "confirmed", "cancelled"]) }),
    fd,
  );
  if (!parsed.ok) return;
  const db = await getDb();
  await db.update(schema.events).set({ status: parsed.data.status }).where(eq(schema.events.id, parsed.data.id as number));
  await syncCleaning();
  await calendarTouched("events");
  refresh();
}

export async function deleteEvent(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.events).where(eq(schema.events.id, parsed.data.id as number));
  await syncCleaning();
  await calendarTouched("events");
  refresh();
}

const occKey = z.object({ id: idField.refine((v) => v != null), originalStart: z.string().datetime() });

const occurrenceForm = occKey.extend({
  title: optStr,
  description: optStr,
  startAt: localDateTime("Start"),
  endAt: localDateTime("End"),
  expectedHeadcount: optInt,
});

/** Edit just one occurrence of a recurring event. */
export async function saveOccurrence(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(occurrenceForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const { timezone } = await ensureSettings();
  const startAt = parseLocalInput(d.startAt, timezone);
  const endAt = parseLocalInput(d.endAt, timezone);
  if (endAt <= startAt) return { error: "End must be after start." };
  const { event } = await loadEventWithOverrides(d.id as number);
  if (!event || event.recurrence === "none") return { error: "Only recurring events have per-occurrence edits. Edit the event instead." };
  const originalStart = new Date(d.originalStart);
  const db = await getDb();
  const values = {
    status: "modified" as const,
    startAt,
    endAt,
    title: d.title && d.title !== event.title ? d.title : null,
    description: d.description && d.description !== event.description ? d.description : null,
    expectedHeadcount: d.expectedHeadcount,
  };
  const existing = (await db.select().from(schema.eventOccurrenceOverrides).where(and(eq(schema.eventOccurrenceOverrides.eventId, event.id), eq(schema.eventOccurrenceOverrides.originalStart, originalStart))))[0];
  if (existing) await db.update(schema.eventOccurrenceOverrides).set(values).where(eq(schema.eventOccurrenceOverrides.id, existing.id));
  else await db.insert(schema.eventOccurrenceOverrides).values({ ...values, eventId: event.id, originalStart });
  await syncCleaning();
  await calendarTouched("events");
  refresh();
  redirect(`/events/${event.id}?o=${encodeURIComponent(originalStart.toISOString())}`);
}

async function setOccurrenceCancelled(fd: FormData, cancelled: boolean) {
  const parsed = parseForm(occKey, fd);
  if (!parsed.ok) return;
  const { event } = await loadEventWithOverrides(parsed.data.id as number);
  if (!event) return;
  const db = await getDb();
  if (event.recurrence === "none") {
    await db.update(schema.events).set({ status: cancelled ? "cancelled" : "confirmed" }).where(eq(schema.events.id, event.id));
  } else {
    const originalStart = new Date(parsed.data.originalStart);
    await db.delete(schema.eventOccurrenceOverrides).where(and(eq(schema.eventOccurrenceOverrides.eventId, event.id), eq(schema.eventOccurrenceOverrides.originalStart, originalStart)));
    if (cancelled) await db.insert(schema.eventOccurrenceOverrides).values({ eventId: event.id, originalStart, status: "cancelled" });
  }
  await syncCleaning();
  await calendarTouched("events");
  refresh();
}

export async function cancelOccurrence(fd: FormData) {
  await requireAdmin();
  await setOccurrenceCancelled(fd, true);
}

export async function restoreOccurrence(fd: FormData) {
  await requireAdmin();
  await setOccurrenceCancelled(fd, false);
}

/** Cancel a recurring series from its next occurrence on; occurrences that already happened remain. */
export async function cancelSeries(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const { event, overrides } = await loadEventWithOverrides(parsed.data.id as number);
  if (!event) return;
  const { timezone } = await ensureSettings();
  const db = await getDb();
  const next = nextOccurrence(toSeries(event), overrides.map(toOverride), new Date(), timezone);
  if (next) {
    const endsOn = endDateBefore(next, timezone);
    if (endsOn < dayKey(event.startAt, timezone)) {
      await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, event.id));
    } else {
      const keep = event.recurrenceEndsOn && event.recurrenceEndsOn < endsOn ? event.recurrenceEndsOn : endsOn;
      await db.update(schema.events).set({ recurrenceEndsOn: keep }).where(eq(schema.events.id, event.id));
    }
  }
  await syncCleaning();
  await calendarTouched("events");
  refresh();
  redirect("/events");
}
