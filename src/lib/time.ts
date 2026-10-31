import { TZDate } from "@date-fns/tz";
import { format, addDays } from "date-fns";

export const DEFAULT_TZ = "America/New_York";

/** Format an instant in the given IANA timezone. */
export function fmt(date: Date | null | undefined, tz: string, pattern: string): string {
  if (!date) return "";
  return format(new TZDate(date, tz), pattern);
}

/** Value for <input type="datetime-local"> showing `date` in tz. */
export function toInputValue(date: Date | null | undefined, tz: string): string {
  return fmt(date, tz, "yyyy-MM-dd'T'HH:mm");
}

/** Value for <input type="date"> showing `date` in tz. */
export function toDateInputValue(date: Date | null | undefined, tz: string): string {
  return fmt(date, tz, "yyyy-MM-dd");
}

/** Parse "yyyy-MM-ddTHH:mm" (or "yyyy-MM-dd") entered as wall-clock time in tz into a UTC instant. */
export function parseLocalInput(value: string, tz: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(value.trim());
  if (!m) throw new Error(`Invalid date/time: ${value}`);
  const [, y, mo, d, h, mi] = m;
  const z = new TZDate(+y, +mo - 1, +d, h ? +h : 0, mi ? +mi : 0, 0, tz);
  return new Date(z.getTime());
}

/** Midnight (start of the calendar day) in tz for the given instant. */
export function startOfDayTz(date: Date, tz: string): Date {
  const z = new TZDate(date, tz);
  return new Date(new TZDate(z.getFullYear(), z.getMonth(), z.getDate(), 0, 0, 0, tz).getTime());
}

/** Calendar-day key yyyy-MM-dd in tz. */
export function dayKey(date: Date, tz: string): string {
  return fmt(date, tz, "yyyy-MM-dd");
}

/** Start instants (in tz) of `count` consecutive calendar days beginning at yyyy-MM-dd. */
export function dayStarts(startKey: string, count: number, tz: string): Date[] {
  const first = parseLocalInput(startKey, tz);
  const out: Date[] = [];
  const base = new TZDate(first.getTime(), tz);
  for (let i = 0; i < count; i++) {
    const d = addDays(base, i);
    out.push(new Date(new TZDate(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, tz).getTime()));
  }
  return out;
}

/** Shift a yyyy-MM-dd key by n days (pure calendar arithmetic). */
export function shiftDayKey(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** Fractional position of instant t on a strip of consecutive days (0..days.length), clamped. */
export function positionInDays(t: Date, starts: Date[]): number {
  const ms = t.getTime();
  const n = starts.length;
  if (ms <= starts[0].getTime()) return 0;
  const last = starts[n - 1].getTime();
  const lastEnd = last + (last - starts[n - 2 >= 0 ? n - 2 : 0].getTime() || 86400000);
  if (ms >= lastEnd) return n;
  for (let i = n - 1; i >= 0; i--) {
    if (ms >= starts[i].getTime()) {
      const end = i + 1 < n ? starts[i + 1].getTime() : lastEnd;
      return i + (ms - starts[i].getTime()) / (end - starts[i].getTime());
    }
  }
  return 0;
}
