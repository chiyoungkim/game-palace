import { createHash } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { dayKey, parseLocalInput, shiftDayKey, startOfDayTz } from "./time";

/** Pure mapping between app items and Google Calendar events (no I/O). */

export type ItemType = "stay" | "event" | "away" | "chore";

export interface GoogleDateTime {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GEvent {
  id: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  description?: string;
  start?: GoogleDateTime;
  end?: GoogleDateTime;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GoogleDateTime;
  updated?: string;
  extendedProperties?: { private?: Record<string, string> };
}

/** The comparable content of an event: what the hash covers. */
export interface Payload {
  title: string;
  description: string;
  allDay: boolean;
  /** timed: UTC ISO to the minute; all-day: yyyy-MM-dd */
  start: string;
  /** all-day: exclusive end day */
  end: string;
}

export interface DesiredItem {
  key: string;
  type: ItemType;
  id: number;
  /** event occurrence: ISO of the original start; chore: the due day; else "" */
  occurrence: string;
  payload: Payload;
  /** when the app last changed the item (for last-writer-wins) */
  updatedAt: Date;
}

export const FOOTER_RE = /\n*— Game Palace: \S+\s*$/;

const minute = (d: Date) => d.toISOString().slice(0, 16) + "Z";

export const keyFor = {
  stay: (id: number) => `stay:${id}`,
  away: (id: number) => `away:${id}`,
  event: (id: number, originalStart: Date | string) => `event:${id}:${typeof originalStart === "string" ? originalStart : originalStart.toISOString()}`,
  chore: (id: number, day: string) => `chore:${id}:${day}`,
};

/** Deterministic Google event id (base32hex alphabet), so an upsert can never create a duplicate. */
export const googleIdFor = (key: string) => "gp" + createHash("sha1").update(key).digest("hex");

export const hashPayload = (p: Payload) => createHash("sha256").update(JSON.stringify([p.title, p.description, p.allDay, p.start, p.end])).digest("hex").slice(0, 24);

export function timedPayload(title: string, description: string, start: Date, end: Date): Payload {
  return { title, description, allDay: false, start: minute(start), end: minute(end) };
}
export function allDayPayload(title: string, description: string, startDay: string, endDayExclusive: string): Payload {
  return { title, description, allDay: true, start: startDay, end: endDayExclusive };
}

/** Is [start,end) whole local days (so Google should show it all-day)? */
export function isWholeDays(start: Date, end: Date, tz: string): boolean {
  if (end.getTime() <= start.getTime()) return false;
  return startOfDayTz(start, tz).getTime() === start.getTime() && startOfDayTz(end, tz).getTime() === end.getTime();
}

export function eventPayload(title: string, description: string, start: Date, end: Date, tz: string): Payload {
  return isWholeDays(start, end, tz) ? allDayPayload(title, description, dayKey(start, tz), dayKey(end, tz)) : timedPayload(title, description, start, end);
}

export const footerFor = (appUrl: string, path: string) => `\n\n— Game Palace: ${appUrl}${path}`;

/** Body for events.insert / events.update. */
export function toGoogleBody(item: DesiredItem, tz: string, footer = ""): GEvent {
  const p = item.payload;
  const base: GEvent = {
    id: googleIdFor(item.key),
    status: "confirmed",
    summary: p.title,
    description: p.description + footer,
    start: p.allDay ? { date: p.start } : { dateTime: p.start.replace("Z", ":00Z"), timeZone: tz },
    end: p.allDay ? { date: p.end } : { dateTime: p.end.replace("Z", ":00Z"), timeZone: tz },
    extendedProperties: { private: { gpType: item.type, gpId: String(item.id), gpOccurrence: item.occurrence } },
  };
  return base;
}

/** The comparable payload of a Google event, or null when it has no usable start/end. */
export function fromGoogle(g: GEvent, tz: string): Payload | null {
  if (!g.start || !g.end) return null;
  const description = (g.description ?? "").replace(FOOTER_RE, "");
  const title = (g.summary ?? "").trim();
  if (g.start.date && g.end.date) return allDayPayload(title, description, g.start.date, g.end.date);
  if (g.start.dateTime && g.end.dateTime) {
    const s = new Date(g.start.dateTime);
    const e = new Date(g.end.dateTime);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
    void tz;
    return timedPayload(title, description, s, e);
  }
  return null;
}

/** Instants for a payload (all-day payloads are local midnights in tz). */
export function payloadRange(p: Payload, tz: string): { start: Date; end: Date } {
  if (p.allDay) return { start: parseLocalInput(p.start, tz), end: parseLocalInput(p.end, tz) };
  return { start: new Date(p.start), end: new Date(p.end) };
}

/** The app-side identity carried in extendedProperties.private. */
export function identityOf(g: GEvent): { type: ItemType; id: number; occurrence: string; key: string } | null {
  const pr = g.extendedProperties?.private;
  if (!pr?.gpType || !pr.gpId) return null;
  const type = pr.gpType as ItemType;
  const id = Number(pr.gpId);
  if (!["stay", "event", "away", "chore"].includes(type) || !Number.isInteger(id)) return null;
  const occurrence = pr.gpOccurrence ?? "";
  const key = type === "stay" ? keyFor.stay(id) : type === "away" ? keyFor.away(id) : type === "event" ? keyFor.event(id, occurrence) : keyFor.chore(id, occurrence);
  return { type, id, occurrence, key };
}

/** Titles typed directly into the Game Palace calendar: "Away..." / a plane = away; "Not hosting..." = not hosting. */
export function classifyImportTitle(title: string): "away" | "not_hosting" | "event" {
  const t = title.trim();
  if (/^(away\b|✈)/i.test(t)) return "away";
  if (/^not hosting\b/i.test(t)) return "not_hosting";
  return "event";
}

/** Strip the leading marker so "✈ Away · Chicago" imports with note "Chicago". */
export function awayNote(title: string): string | null {
  const rest = title.replace(/^\s*(✈️?\s*)?(away|not hosting)?\s*[:·\-–—]?\s*/i, "").trim();
  return rest || null;
}

export interface MappedRecurrence {
  recurrence: "weekly" | "every_2_weeks" | "monthly_by_weekday" | "monthly_by_date";
  recurrenceEndsOn: string | null;
  recurrenceCount: number | null;
}

const BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Map a Google recurrence array (RRULE lines) onto our recurrence types; null when it does not map exactly. */
export function mapRecurrence(lines: string[] | undefined, start: Date, tz: string): MappedRecurrence | null {
  if (!lines || lines.length !== 1 || !/^RRULE:/i.test(lines[0])) return null; // EXDATE/RDATE/multiple rules: expand instead
  const parts = new Map<string, string>();
  for (const seg of lines[0].replace(/^RRULE:/i, "").split(";")) {
    const [k, v] = seg.split("=");
    if (k && v) parts.set(k.toUpperCase(), v.toUpperCase());
  }
  const allowed = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "COUNT", "UNTIL", "WKST", "BYSETPOS"]);
  for (const k of parts.keys()) if (!allowed.has(k)) return null;
  if (parts.has("COUNT") && parts.has("UNTIL")) return null;
  const z = new TZDate(start, tz);
  const dow = z.getDay();
  const d0 = z.getDate();
  const interval = Number(parts.get("INTERVAL") ?? "1");
  const freq = parts.get("FREQ");
  let recurrence: MappedRecurrence["recurrence"] | null = null;
  if (freq === "WEEKLY") {
    const by = parts.get("BYDAY");
    if (by && by !== BYDAY[dow]) return null;
    if (parts.has("BYMONTHDAY") || parts.has("BYSETPOS")) return null;
    if (interval === 1) recurrence = "weekly";
    else if (interval === 2) recurrence = "every_2_weeks";
  } else if (freq === "MONTHLY" && interval === 1) {
    const bmd = parts.get("BYMONTHDAY");
    const by = parts.get("BYDAY");
    if (by) {
      const m = /^(-?\d)?([A-Z]{2})$/.exec(by);
      const nth = m?.[1] ? Number(m[1]) : parts.has("BYSETPOS") ? Number(parts.get("BYSETPOS")) : NaN;
      if (!m || m[2] !== BYDAY[dow] || nth !== Math.ceil(d0 / 7) || bmd) return null;
      recurrence = "monthly_by_weekday";
    } else if (!bmd || Number(bmd) === d0) {
      if (parts.has("BYSETPOS")) return null;
      recurrence = "monthly_by_date";
    }
  }
  if (!recurrence) return null;
  let recurrenceEndsOn: string | null = null;
  let recurrenceCount: number | null = null;
  const until = parts.get("UNTIL");
  if (until) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(until);
    if (!m) return null;
    if (m[4]) {
      const inst = /Z$/.test(until) ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : parseLocalInput(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`, tz);
      recurrenceEndsOn = dayKey(inst, tz);
    } else recurrenceEndsOn = `${m[1]}-${m[2]}-${m[3]}`;
  }
  if (parts.has("COUNT")) {
    const c = Number(parts.get("COUNT"));
    if (!Number.isInteger(c) || c < 1) return null;
    recurrenceCount = c;
  }
  return { recurrence, recurrenceEndsOn, recurrenceCount };
}

export { shiftDayKey };
