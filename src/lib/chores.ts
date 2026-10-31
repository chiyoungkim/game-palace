import { dayKey, shiftDayKey } from "./time";

/**
 * Pure scheduling logic for house chores. All dates are calendar-day keys (yyyy-MM-dd) in the house timezone,
 * so DST never moves a chore: "every Saturday" is always a Saturday regardless of clock changes.
 */

export type ScheduleType = "fixed" | "after_completion" | "one_off";
export type ChoreRecurrence = "daily" | "weekly" | "every_n_weeks" | "monthly_by_date" | "monthly_by_weekday" | "every_n_months" | "yearly";
export type IntervalUnit = "days" | "weeks" | "months";

export interface ChoreLike {
  title?: string;
  scheduleType: ScheduleType;
  recurrence: ChoreRecurrence | null;
  weekdays: number[];
  intervalCount: number | null;
  intervalUnit: IntervalUnit | null;
  dayOfMonth: number | null;
  weekOfMonth: number | null;
  monthOfYear: number | null;
  startDate: string | null;
  dueDate: string | null;
  activeMonths: number[];
  active: boolean;
  snoozedUntil: Date | null;
  createdAt: Date;
}

export interface CompletionLike {
  doneAt: Date;
  skipped?: boolean;
  forDate?: string | null;
}

export type DueState = "overdue" | "today" | "upcoming" | "snoozed" | "done" | "inactive";
export interface Due {
  /** local calendar day the chore is due; null when nothing is pending (done one-off, inactive, unschedulable) */
  dueDay: string | null;
  state: DueState;
  /** days past due (overdue only) */
  overdueDays: number;
}

/* ---------- day-key helpers ---------- */
const parts = (k: string) => k.split("-").map(Number) as [number, number, number];
const mk = (y: number, m: number, d: number) => `${y.toString().padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
export const weekdayOf = (k: string) => {
  const [y, m, d] = parts(k);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
const diffDays = (a: string, b: string) => {
  const [y1, m1, d1] = parts(a);
  const [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86400_000);
};
/** Add whole months, clamping to the end of the target month (Jan 31 + 1 month = Feb 28/29). */
export function addMonthsClamped(k: string, n: number): string {
  const [y, m, d] = parts(k);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return mk(ny, nm, Math.min(d, dim(ny, nm)));
}
/** Date of the nth (1-4) or last (5) given weekday in a month, or null. */
export function nthWeekday(y: number, m: number, weekday: number, nth: number): string | null {
  if (nth >= 5) {
    for (let d = dim(y, m); d >= 1; d--) if (weekdayOf(mk(y, m, d)) === weekday) return mk(y, m, d);
    return null;
  }
  let seen = 0;
  for (let d = 1; d <= dim(y, m); d++) {
    if (weekdayOf(mk(y, m, d)) === weekday && ++seen === nth) return mk(y, m, d);
  }
  return null;
}

const inSeason = (c: Pick<ChoreLike, "activeMonths">, k: string) => c.activeMonths.length === 0 || c.activeMonths.includes(parts(k)[1]);

/** First day on/after `k` that falls in an active month. */
function snapToSeason(c: Pick<ChoreLike, "activeMonths">, k: string): string {
  if (inSeason(c, k)) return k;
  let [y, m] = parts(k);
  for (let i = 0; i < 13; i++) {
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    if (c.activeMonths.includes(m)) return mk(y, m, 1);
  }
  return k;
}

/**
 * Scheduled days of a FIXED chore within [from, to] (inclusive), ignoring completions.
 * Seasonal windows filter out occurrences outside active months.
 */
export function fixedOccurrences(c: ChoreLike, from: string, to: string): string[] {
  const out: string[] = [];
  if (c.scheduleType !== "fixed" || !c.recurrence || from > to) return out;
  const anchor = c.startDate ?? dayKey(c.createdAt, "UTC");
  const push = (k: string) => {
    if (k >= from && k <= to && inSeason(c, k)) out.push(k);
  };
  switch (c.recurrence) {
    case "daily":
      for (let k = from; k <= to; k = shiftDayKey(k, 1)) push(k);
      break;
    case "weekly": {
      const days = c.weekdays.length ? c.weekdays : [weekdayOf(anchor)];
      for (let k = from; k <= to; k = shiftDayKey(k, 1)) if (days.includes(weekdayOf(k))) push(k);
      break;
    }
    case "every_n_weeks": {
      const n = Math.max(1, c.intervalCount ?? 2);
      const days = c.weekdays.length ? c.weekdays : [weekdayOf(anchor)];
      // week blocks start on the anchor's Sunday
      const anchorSunday = shiftDayKey(anchor, -weekdayOf(anchor));
      for (let k = from; k <= to; k = shiftDayKey(k, 1)) {
        const weekIdx = Math.floor(diffDays(shiftDayKey(k, -weekdayOf(k)), anchorSunday) / 7);
        if (weekIdx >= 0 && weekIdx % n === 0 && days.includes(weekdayOf(k)) && k >= anchor) push(k);
      }
      break;
    }
    case "monthly_by_date": {
      const dom = c.dayOfMonth ?? parts(anchor)[2];
      let [y, m] = parts(from);
      const [ty, tm] = parts(to);
      while (y < ty || (y === ty && m <= tm)) {
        push(mk(y, m, Math.min(dom, dim(y, m)))); // 31st clamps to month end
        if (++m > 12) {
          m = 1;
          y++;
        }
      }
      break;
    }
    case "monthly_by_weekday": {
      const wd = c.weekdays[0] ?? weekdayOf(anchor);
      const nth = c.weekOfMonth ?? Math.min(5, Math.ceil(parts(anchor)[2] / 7));
      let [y, m] = parts(from);
      const [ty, tm] = parts(to);
      while (y < ty || (y === ty && m <= tm)) {
        const k = nthWeekday(y, m, wd, nth);
        if (k) push(k);
        if (++m > 12) {
          m = 1;
          y++;
        }
      }
      break;
    }
    case "every_n_months": {
      const n = Math.max(1, c.intervalCount ?? 3);
      const [ay, am, ad] = parts(anchor);
      // iterate anchor + i*n months (always from the anchor so clamping never drifts)
      for (let i = 0; i < 2000; i++) {
        const total = ay * 12 + (am - 1) + i * n;
        const y = Math.floor(total / 12);
        const m = (total % 12) + 1;
        const k = mk(y, m, Math.min(ad, dim(y, m)));
        if (k > to) break;
        push(k);
      }
      break;
    }
    case "yearly": {
      const m = c.monthOfYear ?? parts(anchor)[1];
      const d = c.dayOfMonth ?? parts(anchor)[2];
      for (let y = parts(from)[0]; y <= parts(to)[0]; y++) push(mk(y, m, Math.min(d, dim(y, m)))); // Feb 29 -> Feb 28
      break;
    }
  }
  return out;
}

/** The latest day this chore's schedule has been satisfied through (done, skipped or finished early), or null. */
export function satisfiedThrough(completions: CompletionLike[], tz: string): string | null {
  let best: string | null = null;
  for (const c of completions) {
    for (const k of [dayKey(c.doneAt, tz), c.forDate ?? null]) if (k && (!best || k > best)) best = k;
  }
  return best;
}

export function lastDoneAt(completions: CompletionLike[]): Date | null {
  const real = completions.filter((c) => !c.skipped);
  return real.length ? new Date(Math.max(...real.map((c) => c.doneAt.getTime()))) : null;
}

/** Day an after-completion chore is next due. */
export function addInterval(k: string, count: number, unit: IntervalUnit): string {
  if (unit === "days") return shiftDayKey(k, count);
  if (unit === "weeks") return shiftDayKey(k, count * 7);
  return addMonthsClamped(k, count);
}

/**
 * When is this chore next due?
 * - fixed: the most recent scheduled day not yet completed (overdue if before today; missed days do not pile up),
 *   otherwise the next scheduled day.
 * - after_completion: last completion + interval; never done = due now.
 * - one_off: its due date until done.
 * Seasonal windows push/skip anything outside the active months. Snoozed chores report state "snoozed".
 */
export function nextDue(chore: ChoreLike, completions: CompletionLike[], now: Date, tz: string): Due {
  const today = dayKey(now, tz);
  const none = (state: DueState): Due => ({ dueDay: null, state, overdueDays: 0 });
  if (!chore.active) return none("inactive");
  let due: string | null = null;

  if (chore.scheduleType === "one_off") {
    if (completions.length > 0) return none("done");
    due = chore.dueDate ?? today;
  } else if (chore.scheduleType === "after_completion") {
    const last = lastDoneAt(completions);
    const n = chore.intervalCount ?? 1;
    const unit = chore.intervalUnit ?? "days";
    due = snapToSeason(chore, last ? addInterval(dayKey(last, tz), n, unit) : today);
  } else {
    const createdDay = dayKey(chore.createdAt, tz);
    const through = satisfiedThrough(completions, tz);
    // never completed: only occurrences from the day the chore was created onwards count
    const lower = through ? shiftDayKey(through, 1) : createdDay;
    if (lower <= today) {
      const missed = fixedOccurrences(chore, lower, today);
      if (missed.length) due = missed[missed.length - 1];
    }
    if (!due) {
      const from = shiftDayKey(today, 1) > lower ? shiftDayKey(today, 1) : lower;
      due = fixedOccurrences(chore, from, shiftDayKey(from, 800))[0] ?? null;
    }
  }

  if (!due) return none("inactive");
  if (chore.snoozedUntil && chore.snoozedUntil > now) {
    const until = dayKey(chore.snoozedUntil, tz);
    return { dueDay: until > due ? until : due, state: "snoozed", overdueDays: 0 };
  }
  if (due < today) return { dueDay: due, state: "overdue", overdueDays: diffDays(today, due) };
  return { dueDay: due, state: due === today ? "today" : "upcoming", overdueDays: 0 };
}

/**
 * All days a chore is due within [today, today+horizonDays] (for the calendar feed).
 * Fixed chores list every scheduled day; others at most one.
 */
export function dueDaysWithin(chore: ChoreLike, completions: CompletionLike[], now: Date, tz: string, horizonDays: number): string[] {
  const today = dayKey(now, tz);
  const end = shiftDayKey(today, horizonDays);
  const d = nextDue(chore, completions, now, tz);
  if (!d.dueDay) return [];
  const first = d.dueDay < today ? today : d.dueDay;
  if (chore.scheduleType !== "fixed") return first <= end ? [first] : [];
  const through = satisfiedThrough(completions, tz);
  const from = through && shiftDayKey(through, 1) > first ? shiftDayKey(through, 1) : first;
  const days = fixedOccurrences(chore, from, end);
  if (d.state === "overdue") return [today, ...days.filter((x) => x > today)];
  return days;
}

/* ---------- guests ---------- */
export interface StayRange {
  arriveAt: Date;
  departAt: Date;
}
/** Is the house hosting an approved stay on that local day (arrival through departure day)? */
export function guestsOnDay(day: string, stays: StayRange[], tz: string): boolean {
  return stays.some((s) => dayKey(s.arriveAt, tz) <= day && day <= dayKey(s.departAt, tz));
}
/** First day on/after `from` without guests within `maxDays`, or null. */
export function suggestGuestFreeDay(from: string, stays: StayRange[], tz: string, maxDays = 60): string | null {
  for (let i = 0; i <= maxDays; i++) {
    const k = shiftDayKey(from, i);
    if (!guestsOnDay(k, stays, tz)) return k;
  }
  return null;
}
export interface GuestConflict {
  conflict: boolean;
  suggestedDay: string | null;
}
export function guestConflict(chore: Pick<ChoreLike, "activeMonths"> & { avoidWhenGuests: boolean }, dueDay: string | null, stays: StayRange[], tz: string): GuestConflict {
  if (!chore.avoidWhenGuests || !dueDay || !guestsOnDay(dueDay, stays, tz)) return { conflict: false, suggestedDay: null };
  return { conflict: true, suggestedDay: suggestGuestFreeDay(dueDay, stays, tz, 60) };
}

/* ---------- plain-English schedule ---------- */
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const plural = (n: number, w: string) => (n === 1 ? w : `${w}s`);

export function describeSchedule(c: ChoreLike): string {
  const season = c.activeMonths.length ? `, ${monthRange(c.activeMonths)} only` : "";
  if (c.scheduleType === "one_off") return c.dueDate ? `Once, on ${fmtKey(c.dueDate)}` : "One time";
  if (c.scheduleType === "after_completion") {
    const n = c.intervalCount ?? 1;
    const u = c.intervalUnit ?? "days";
    return `${n === 1 ? `Every ${u.slice(0, -1)}` : `Every ${n} ${u}`} after last done${season}`;
  }
  switch (c.recurrence) {
    case "daily":
      return `Every day${season}`;
    case "weekly":
      return `Every ${list(c.weekdays.length ? [...c.weekdays].sort().map((d) => DAYS[d]) : ["week"])}${season}`;
    case "every_n_weeks":
      return `Every ${c.intervalCount ?? 2} weeks${c.weekdays.length ? ` on ${list([...c.weekdays].sort().map((d) => DAYS[d]))}` : ""}${season}`;
    case "monthly_by_date":
      return `Monthly on the ${ord(c.dayOfMonth ?? 1)}${season}`;
    case "monthly_by_weekday":
      return `Monthly on the ${c.weekOfMonth === 5 ? "last" : ord(c.weekOfMonth ?? 1)} ${DAYS[c.weekdays[0] ?? 0]}${season}`;
    case "every_n_months":
      return `Every ${c.intervalCount === 1 ? "month" : `${c.intervalCount ?? 3} months`}${season}`;
    case "yearly":
      return `Every year on ${MONTHS[(c.monthOfYear ?? 1) - 1]} ${c.dayOfMonth ?? 1}${season}`;
    default:
      return "No schedule";
  }
}

function monthRange(ms: number[]): string {
  const s = [...new Set(ms)].sort((a, b) => a - b);
  const contiguous = s.every((m, i) => i === 0 || m === s[i - 1] + 1);
  if (s.length > 2 && contiguous) return `${MONTHS[s[0] - 1].slice(0, 3)}–${MONTHS[s[s.length - 1] - 1].slice(0, 3)}`;
  return list(s.map((m) => MONTHS[m - 1].slice(0, 3)));
}

export function fmtKey(k: string): string {
  const [y, m, d] = parts(k);
  return `${MONTHS[m - 1].slice(0, 3)} ${d}${y !== new Date().getUTCFullYear() ? `, ${y}` : ""}`;
}
export { plural };
