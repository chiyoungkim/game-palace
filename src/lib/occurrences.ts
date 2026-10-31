import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { expandOccurrences, type Occurrence, type OverrideLike, type SeriesLike } from "./recurrence";

export type EventRow = typeof schema.events.$inferSelect;
export type OverrideRow = typeof schema.eventOccurrenceOverrides.$inferSelect;

export interface EventOccurrence extends Occurrence {
  event: EventRow;
}

export const toSeries = (e: EventRow): SeriesLike => ({
  id: e.id,
  title: e.title,
  description: e.description,
  expectedHeadcount: e.expectedHeadcount,
  startAt: e.startAt,
  endAt: e.endAt,
  recurrence: e.recurrence,
  recurrenceEndsOn: e.recurrenceEndsOn,
  recurrenceCount: e.recurrenceCount,
});

export const toOverride = (o: OverrideRow): OverrideLike => ({
  originalStart: o.originalStart,
  status: o.status,
  startAt: o.startAt,
  endAt: o.endAt,
  title: o.title,
  description: o.description,
  expectedHeadcount: o.expectedHeadcount,
});

/** Group override rows by event id. */
export function groupOverrides(rows: OverrideRow[]): Map<number, OverrideRow[]> {
  const m = new Map<number, OverrideRow[]>();
  for (const r of rows) m.set(r.eventId, [...(m.get(r.eventId) ?? []), r]);
  return m;
}

/** Expand already-loaded events into occurrences overlapping the range. Cancelled events yield nothing. */
export function expandEvents(
  events: EventRow[],
  overrides: OverrideRow[],
  range: { from: Date; to: Date },
  tz: string,
  opts: { includeCancelled?: boolean } = {},
): EventOccurrence[] {
  const byEvent = groupOverrides(overrides);
  const out: EventOccurrence[] = [];
  for (const e of events) {
    if (e.status === "cancelled" && !opts.includeCancelled) continue;
    for (const o of expandOccurrences(toSeries(e), (byEvent.get(e.id) ?? []).map(toOverride), range, tz, opts)) out.push({ ...o, event: e });
  }
  return out.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/** Load events + overrides and expand them for a range. */
export async function loadOccurrences(range: { from: Date; to: Date }, tz: string, opts: { includeCancelled?: boolean } = {}): Promise<EventOccurrence[]> {
  const db = await getDb();
  const [events, overrides] = await Promise.all([db.select().from(schema.events), db.select().from(schema.eventOccurrenceOverrides)]);
  return expandEvents(events, overrides, range, tz, opts);
}

export async function loadEventWithOverrides(id: number) {
  const db = await getDb();
  const event = (await db.select().from(schema.events).where(eq(schema.events.id, id)))[0];
  const overrides = event ? await db.select().from(schema.eventOccurrenceOverrides).where(eq(schema.eventOccurrenceOverrides.eventId, id)) : [];
  return { event, overrides };
}

export const occHref = (base: string, id: number, originalStart: Date) => `${base}/${id}?o=${encodeURIComponent(originalStart.toISOString())}`;
