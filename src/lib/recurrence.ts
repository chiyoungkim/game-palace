import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { dayKey, shiftDayKey } from "./time";

export type Recurrence = "none" | "weekly" | "every_2_weeks" | "monthly_by_weekday" | "monthly_by_date";

export interface SeriesLike {
  id: number;
  title: string;
  description?: string | null;
  expectedHeadcount?: number | null;
  /** First occurrence. */
  startAt: Date;
  endAt: Date;
  recurrence: Recurrence;
  /** Inclusive local end date, yyyy-MM-dd. */
  recurrenceEndsOn?: string | null;
  /** Total number of occurrences (skipped months do not count). */
  recurrenceCount?: number | null;
}

export interface OverrideLike {
  originalStart: Date;
  status: "cancelled" | "modified";
  startAt?: Date | null;
  endAt?: Date | null;
  title?: string | null;
  description?: string | null;
  expectedHeadcount?: number | null;
}

export interface Occurrence {
  eventId: number;
  /** Identity of the occurrence (stable across edits of that occurrence). */
  originalStart: Date;
  startAt: Date;
  endAt: Date;
  title: string;
  description: string | null;
  expectedHeadcount: number | null;
  index: number;
  recurring: boolean;
  status: "scheduled" | "modified" | "cancelled";
}

const DAY = 86400_000;
const SLACK = 60 * DAY;
const MAX_STEPS = 20000;

const daysInMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

function wall(y: number, m0: number, d: number, h: number, mi: number, tz: string): Date {
  return new Date(new TZDate(y, m0, d, h, mi, 0, tz).getTime());
}

interface Cand {
  index: number;
  y: number;
  m0: number;
  d: number;
}

function* candidates(series: SeriesLike, tz: string): Generator<Cand> {
  const z = new TZDate(series.startAt, tz);
  const y0 = z.getFullYear();
  const m0 = z.getMonth();
  const d0 = z.getDate();
  const kind = series.recurrence;
  if (kind === "none") {
    yield { index: 0, y: y0, m0, d: d0 };
    return;
  }
  let index = 0;
  if (kind === "weekly" || kind === "every_2_weeks") {
    const step = kind === "weekly" ? 7 : 14;
    for (let n = 0; n < MAX_STEPS; n++) {
      const dt = new Date(Date.UTC(y0, m0, d0 + step * n));
      yield { index: index++, y: dt.getUTCFullYear(), m0: dt.getUTCMonth(), d: dt.getUTCDate() };
    }
    return;
  }
  const dow = new Date(Date.UTC(y0, m0, d0)).getUTCDay();
  const nth = Math.ceil(d0 / 7);
  for (let j = 0; j < MAX_STEPS; j++) {
    const base = new Date(Date.UTC(y0, m0 + j, 1));
    const y = base.getUTCFullYear();
    const mm = base.getUTCMonth();
    let d: number;
    if (kind === "monthly_by_date") d = d0;
    else d = 1 + ((dow - base.getUTCDay() + 7) % 7) + 7 * (nth - 1);
    if (d > daysInMonth(y, mm)) continue; // e.g. 31st in a 30-day month, or a 5th Saturday that doesn't exist
    yield { index: index++, y, m0: mm, d };
  }
}

/**
 * Expand a series (plus per-occurrence overrides) into the occurrences overlapping [from, to).
 * Occurrences are computed in wall-clock time in `tz`, so a 7pm event stays 7pm across DST changes.
 */
export function expandOccurrences(
  series: SeriesLike,
  overrides: OverrideLike[],
  range: { from: Date; to: Date },
  tz: string,
  opts: { includeCancelled?: boolean } = {},
): Occurrence[] {
  const sz = new TZDate(series.startAt, tz);
  const ez = new TZDate(series.endAt, tz);
  const startMin = sz.getHours() * 60 + sz.getMinutes();
  const durMin = Math.round((Date.UTC(ez.getFullYear(), ez.getMonth(), ez.getDate(), ez.getHours(), ez.getMinutes()) - Date.UTC(sz.getFullYear(), sz.getMonth(), sz.getDate(), sz.getHours(), sz.getMinutes())) / 60000);
  const byStart = new Map(overrides.map((o) => [o.originalStart.getTime(), o]));
  const out: Occurrence[] = [];
  const recurring = series.recurrence !== "none";
  const hardStop = range.to.getTime() + SLACK;

  for (const c of candidates(series, tz)) {
    if (series.recurrenceCount != null && series.recurrenceCount > 0 && c.index >= series.recurrenceCount) break;
    const key = `${c.y}-${String(c.m0 + 1).padStart(2, "0")}-${String(c.d).padStart(2, "0")}`;
    if (series.recurrenceEndsOn && key > series.recurrenceEndsOn) break;
    const originalStart = wall(c.y, c.m0, c.d, Math.floor(startMin / 60), startMin % 60, tz);
    if (originalStart.getTime() > hardStop) break;
    const endUtc = new Date(Date.UTC(c.y, c.m0, c.d, 0, startMin + durMin));
    const originalEnd = wall(endUtc.getUTCFullYear(), endUtc.getUTCMonth(), endUtc.getUTCDate(), endUtc.getUTCHours(), endUtc.getUTCMinutes(), tz);
    const ov = byStart.get(originalStart.getTime());
    const cancelled = ov?.status === "cancelled";
    const startAt = ov?.status === "modified" && ov.startAt ? ov.startAt : originalStart;
    const endAt = ov?.status === "modified" && ov.endAt ? ov.endAt : originalEnd;
    if (!(endAt.getTime() > range.from.getTime() && startAt.getTime() < range.to.getTime())) {
      // zero-length events at the range start still count
      if (!(endAt.getTime() === startAt.getTime() && startAt.getTime() >= range.from.getTime() && startAt.getTime() < range.to.getTime())) continue;
    }
    if (cancelled && !opts.includeCancelled) continue;
    const mod = ov?.status === "modified";
    out.push({
      eventId: series.id,
      originalStart,
      startAt,
      endAt,
      title: (mod && ov.title) || series.title,
      description: (mod && ov.description) || series.description || null,
      expectedHeadcount: mod && ov.expectedHeadcount != null ? ov.expectedHeadcount : (series.expectedHeadcount ?? null),
      index: c.index,
      recurring,
      status: cancelled ? "cancelled" : mod ? "modified" : "scheduled",
    });
  }
  return out.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/** The first non-cancelled occurrence starting at or after `after` (searching ~2 years ahead). */
export function nextOccurrence(series: SeriesLike, overrides: OverrideLike[], after: Date, tz: string): Occurrence | null {
  const found = expandOccurrences(series, overrides, { from: after, to: new Date(after.getTime() + 800 * DAY) }, tz).filter((o) => o.startAt.getTime() >= after.getTime());
  return found[0] ?? null;
}

/** Find one occurrence by its original start (works for cancelled and moved occurrences too). */
export function occurrenceAt(series: SeriesLike, overrides: OverrideLike[], originalStart: Date, tz: string): Occurrence | null {
  const span = 400 * DAY;
  const all = expandOccurrences(series, overrides, { from: new Date(originalStart.getTime() - span), to: new Date(originalStart.getTime() + span) }, tz, { includeCancelled: true });
  return all.find((o) => o.originalStart.getTime() === originalStart.getTime()) ?? null;
}

/** Local end date (inclusive) that cancels every occurrence from `next` onwards but keeps earlier ones. */
export function endDateBefore(next: Occurrence, tz: string): string {
  return shiftDayKey(dayKey(next.startAt, tz), -1);
}

/** Identifier used in URLs / UIDs / cleaning keys. */
export const occurrenceKey = (o: { originalStart: Date }) => o.originalStart.toISOString();

// ---------- human summary ----------
const ORD = ["", "1st", "2nd", "3rd", "4th", "5th"];

function timeRange(start: Date, end: Date, tz: string): string {
  const a = new TZDate(start, tz);
  const b = new TZDate(end, tz);
  const fmt = (z: TZDate, withMeridiem: boolean) => format(z, withMeridiem ? "h:mm a" : "h:mm");
  const sameMeridiem = format(a, "a") === format(b, "a");
  return sameMeridiem ? `${fmt(a, false)}–${fmt(b, true)}` : `${fmt(a, true)}–${fmt(b, true)}`;
}

export function describeRecurrence(
  s: Pick<SeriesLike, "startAt" | "endAt" | "recurrence" | "recurrenceEndsOn" | "recurrenceCount">,
  tz: string,
  now: Date = new Date(),
): string {
  const z = new TZDate(s.startAt, tz);
  const weekday = format(z, "EEEE");
  const times = timeRange(s.startAt, s.endAt, tz);
  let head: string;
  switch (s.recurrence) {
    case "weekly":
      head = `Every ${weekday}`;
      break;
    case "every_2_weeks":
      head = `Every other ${weekday}`;
      break;
    case "monthly_by_weekday":
      head = `Monthly on the ${ORD[Math.ceil(z.getDate() / 7)]} ${weekday}`;
      break;
    case "monthly_by_date": {
      const d = z.getDate();
      const suffix = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
      head = `Monthly on the ${d}${suffix}`;
      break;
    }
    default:
      return `${format(z, "EEE, MMM d")}, ${times}`;
  }
  let tail = "";
  if (s.recurrenceEndsOn) {
    const [y, m, d] = s.recurrenceEndsOn.split("-").map(Number);
    const showYear = Math.abs(Date.UTC(y, m - 1, d) - now.getTime()) > 330 * DAY; // omit the year when the end date is within about a year
    tail = `, until ${format(new Date(y, m - 1, d), showYear ? "MMM d, yyyy" : "MMM d")}`;
  } else if (s.recurrenceCount) {
    tail = `, ${s.recurrenceCount} time${s.recurrenceCount === 1 ? "" : "s"}`;
  }
  return `${head}, ${times}${tail}`;
}
