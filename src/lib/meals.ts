import { dayKey, parseLocalInput, shiftDayKey } from "./time";

/** Monday (yyyy-MM-dd) of the week containing `day`. */
export function mondayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sun
  return shiftDayKey(day, -((dow + 6) % 7));
}
export const weekDays = (weekStart: string): string[] => Array.from({ length: 7 }, (_, i) => shiftDayKey(weekStart, i));
export const weekIndexOf = (weekStart: string): number => Math.floor(Date.parse(weekStart + "T00:00:00Z") / (7 * 86400_000));
export const currentWeekStart = (now: Date, tz: string) => mondayOf(dayKey(now, tz));

export interface MealStay {
  guestId: number;
  partnerGuestId: number | null;
  /** everyone on the stay (members and name-only guests); when missing: 2 with a partner, else 1 */
  partySize?: number;
  status: string;
  arriveAt: Date;
  departAt: Date;
  /** true when the stay is in a house room (or has no room yet); false for external places */
  inHouse: boolean;
}

/** Approved stays present in the house on `day` (overlap with that calendar day). */
export function staysPresent<T extends MealStay>(day: string, tz: string, stays: T[], opts: { includeExternal?: boolean } = {}): T[] {
  const start = parseLocalInput(day, tz);
  const end = parseLocalInput(shiftDayKey(day, 1), tz);
  return stays.filter((s) => s.status === "approved" && (opts.includeExternal || s.inHouse) && s.arriveAt < end && s.departAt > start);
}

/** Suggested headcount for meals that day: 2 hosts + the people of approved house stays present. */
export function headcountForDay(day: string, tz: string, stays: MealStay[], hosts = 2): number {
  return hosts + staysPresent(day, tz, stays).reduce((n, s) => n + (s.partySize ?? (s.partnerGuestId ? 2 : 1)), 0);
}

export interface MealEntryLike {
  date: string;
  servings: number | null;
}
/** Servings to cook for an entry: the override, otherwise the day's headcount. */
export const entryServings = (e: MealEntryLike, headcount: Record<string, number>): number => e.servings ?? headcount[e.date] ?? 2;
