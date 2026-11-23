import { describeSchedule, type ChoreLike, type ChoreRecurrence, type IntervalUnit, type ScheduleType } from "./chores";

/**
 * Pure parser + planner for the bulk chore import (/chores/import). No database, no I/O.
 * Text format (forgiving):
 *   ## Upstairs bathroom
 *   weekly: toilet, sink, mirror
 *   - every 2 weeks: wash bath mats
 *   ## Whole house
 *   weekly (Tue): take out trash
 * or CSV with columns space, task, frequency, (day, assignee, minutes, notes).
 */

export interface ParsedSchedule {
  scheduleType: Exclude<ScheduleType, "one_off">;
  recurrence: ChoreRecurrence | null;
  weekdays: number[];
  intervalCount: number | null;
  intervalUnit: IntervalUnit | null;
  dayOfMonth: number | null;
  weekOfMonth: number | null;
  monthOfYear: number | null;
  activeMonths: number[];
  /** something in the text was ignored (e.g. a weekday on a yearly chore) */
  note?: string;
}

const DOW: Record<string, number> = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const MON: Record<string, number> = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
const SEASON: Record<string, number[]> = { spring: [3, 4, 5], summer: [6, 7, 8], fall: [9, 10, 11], autumn: [9, 10, 11], winter: [12, 1, 2] };
const ORD: Record<string, number> = { "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, "5th": 5, last: 5 };
const DEFAULT_WEEKDAY = 6; // Saturday, same default as the chore form

const NUMWORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : NUMWORDS[s]);

const blank = (): ParsedSchedule => ({ scheduleType: "fixed", recurrence: null, weekdays: [], intervalCount: null, intervalUnit: null, dayOfMonth: null, weekOfMonth: null, monthOfYear: null, activeMonths: [] });

/** Months covered by "Oct", "Sep–Nov", "sep to nov", "fall". Wraps around the year end. */
function monthsIn(text: string): number[] {
  const t = text.toLowerCase();
  for (const [k, v] of Object.entries(SEASON)) if (new RegExp(`\\b${k}\\b`).test(t)) return v;
  const range = /\b([a-z]{3,9})\s*(?:-|–|—|to|through|thru)\s*([a-z]{3,9})\b/.exec(t);
  if (range && MON[range[1]] && MON[range[2]]) {
    const out: number[] = [];
    for (let m = MON[range[1]]; ; m = (m % 12) + 1) {
      out.push(m);
      if (m === MON[range[2]] || out.length > 12) break;
    }
    return out;
  }
  const found = [...t.matchAll(/\b([a-z]{3,9})\b/g)].map((m) => MON[m[1]]).filter(Boolean);
  return [...new Set(found)];
}
const weekdaysIn = (text: string): number[] => [...new Set([...text.toLowerCase().matchAll(/\b([a-z]{3,9})\b/g)].map((m) => DOW[m[1]]).filter((d) => d !== undefined))].sort();

/** Turn a frequency phrase into a schedule, or null when it isn't one. */
export function parseFrequency(input: string): ParsedSchedule | null {
  const s = input.toLowerCase().replace(/[:.]+\s*$/, "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const parens = [...s.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]).join(" ");
  const base = s.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  // "weekly on tue", "every 2 weeks on mon": words after "on" are modifiers too
  const onMatch = /\bon\s+(.+)$/.exec(base);
  const mods = `${parens} ${onMatch ? onMatch[1] : ""}`.trim();
  const head = (onMatch ? base.slice(0, onMatch.index) : base).trim();
  const out = blank();
  const withMonths = (p: ParsedSchedule) => {
    const wide = monthsIn(mods);
    if (wide.length > 1 || (wide.length === 1 && p.recurrence !== "yearly" && /^(?:\w+\s*(?:-|–|—|to|through)\s*\w+|spring|summer|fall|autumn|winter)$/.test(mods.trim()))) p.activeMonths = wide;
    return p;
  };
  const wd = weekdaysIn(mods || head);

  // after N units / every N units
  const m = /^(after|every|each)\s+(\w+)\s+(day|week|month|year)s?(?:\s+after.*)?$/.exec(head);
  if (m && num(m[2])) {
    const n = num(m[2]);
    const unit = m[3];
    if (m[1] === "after" || head.endsWith("after last done")) {
      out.scheduleType = "after_completion";
      out.intervalCount = unit === "year" ? n * 12 : n;
      out.intervalUnit = unit === "day" ? "days" : unit === "week" ? "weeks" : "months";
      return out;
    }
    if (unit === "day") {
      if (n === 1) return withMonths({ ...out, recurrence: "daily" });
      out.scheduleType = "after_completion"; // "every 90 days" means 90 days after it was last done
      out.intervalCount = n;
      out.intervalUnit = "days";
      return out;
    }
    if (unit === "week") {
      if (n === 1) return withMonths({ ...out, recurrence: "weekly", weekdays: wd.length ? wd : [DEFAULT_WEEKDAY] });
      return withMonths({ ...out, recurrence: "every_n_weeks", intervalCount: n, weekdays: [wd[0] ?? DEFAULT_WEEKDAY] });
    }
    if (unit === "month") {
      if (n === 1) return parseFrequency(`monthly ${parens ? `(${parens})` : ""}`);
      return withMonths({ ...out, recurrence: "every_n_months", intervalCount: n });
    }
    // years
    if (n === 1) return parseFrequency(`yearly ${parens ? `(${parens})` : ""}`);
    out.scheduleType = "after_completion";
    out.intervalCount = n * 12;
    out.intervalUnit = "months";
    return out;
  }
  if (/^(daily|every day|each day|nightly|every night|everyday)$/.test(head)) return withMonths({ ...out, recurrence: "daily" });
  if (/^(biweekly|bi-weekly|fortnightly|every other week|every second week)$/.test(head)) return withMonths({ ...out, recurrence: "every_n_weeks", intervalCount: 2, weekdays: [wd[0] ?? DEFAULT_WEEKDAY] });
  if (/^(weekly|every week|each week|once a week|a week)$/.test(head)) return withMonths({ ...out, recurrence: "weekly", weekdays: wd.length ? wd : [DEFAULT_WEEKDAY] });
  const everyDow = /^(?:every|each)\s+([a-z]+)$/.exec(head);
  if (everyDow && DOW[everyDow[1]] !== undefined) return withMonths({ ...out, recurrence: "weekly", weekdays: [DOW[everyDow[1]]] });
  if (/^(monthly|every month|each month|once a month)$/.test(head)) {
    const ow = /\b(1st|2nd|3rd|4th|5th|first|second|third|fourth|last)\s+([a-z]+)/.exec(mods);
    if (ow && DOW[ow[2]] !== undefined) return withMonths({ ...out, recurrence: "monthly_by_weekday", weekOfMonth: ORD[ow[1]], weekdays: [DOW[ow[2]]] });
    const dom = /\b(\d{1,2})(?:st|nd|rd|th)?\b/.exec(mods);
    const day = dom ? Number(dom[1]) : mods.includes("last") ? 31 : 1;
    return withMonths({ ...out, recurrence: "monthly_by_date", dayOfMonth: day >= 1 && day <= 31 ? day : 1 });
  }
  if (/^(quarterly|every quarter|each quarter)$/.test(head)) return withMonths({ ...out, recurrence: "every_n_months", intervalCount: 3 });
  if (/^(semi-?annual(ly)?|bi-?annual(ly)?|twice a year|twice yearly|every half year|half-?yearly)$/.test(head)) return withMonths({ ...out, recurrence: "every_n_months", intervalCount: 6 });
  if (/^(yearly|annually|annual|every year|each year|once a year)$/.test(head)) {
    const months = monthsIn(mods);
    const dom = /\b(\d{1,2})(?:st|nd|rd|th)?\b/.exec(mods);
    out.recurrence = "yearly";
    out.monthOfYear = months[0] ?? 1;
    out.dayOfMonth = dom && Number(dom[1]) >= 1 && Number(dom[1]) <= 31 ? Number(dom[1]) : 1;
    if (wd.length) out.note = "weekday ignored for a yearly chore";
    return out;
  }
  // a season or month range by itself: once a year at the start of the window, only active in it
  const bare = (head || mods).trim();
  if (!head || head === mods.trim() || SEASON[head]) {
    const months = monthsIn(bare);
    if (months.length && (SEASON[bare.replace(/[^a-z]/g, "")] || /(?:-|–|—|to|through)/.test(bare) || months.length > 1)) return { ...out, recurrence: "yearly", monthOfYear: months[0], dayOfMonth: 1, activeMonths: months };
  }
  if (SEASON[head]) return { ...out, recurrence: "yearly", monthOfYear: SEASON[head][0], dayOfMonth: 1, activeMonths: SEASON[head] };
  return null;
}

/** Stable text key for grouping lines that share a schedule. */
export const scheduleKey = (s: ParsedSchedule) => JSON.stringify([s.scheduleType, s.recurrence, s.weekdays, s.intervalCount, s.intervalUnit, s.dayOfMonth, s.weekOfMonth, s.monthOfYear, s.activeMonths]);

export function freqLabel(s: ParsedSchedule): string {
  if (s.scheduleType === "after_completion") return `every ${s.intervalCount} ${s.intervalUnit}`;
  switch (s.recurrence) {
    case "daily": return "daily";
    case "weekly": return "weekly";
    case "every_n_weeks": return s.intervalCount === 2 ? "biweekly" : `every ${s.intervalCount} weeks`;
    case "monthly_by_date":
    case "monthly_by_weekday": return "monthly";
    case "every_n_months": return s.intervalCount === 3 ? "quarterly" : s.intervalCount === 12 ? "yearly" : `every ${s.intervalCount} months`;
    case "yearly": return s.activeMonths.length > 1 ? "seasonal" : "yearly";
    default: return "recurring";
  }
}

export function scheduleText(s: ParsedSchedule): string {
  const like: ChoreLike = { scheduleType: s.scheduleType, recurrence: s.recurrence, weekdays: s.weekdays, intervalCount: s.intervalCount, intervalUnit: s.intervalUnit, dayOfMonth: s.dayOfMonth, weekOfMonth: s.weekOfMonth, monthOfYear: s.monthOfYear, startDate: null, dueDate: null, activeMonths: s.activeMonths, active: true, snoozedUntil: null, createdAt: new Date(0) };
  return describeSchedule(like) + (s.note ? ` (${s.note})` : "");
}

/* ---------------- text / CSV -> rows ---------------- */

export const WHOLE_HOUSE = ["whole house", "the whole house", "house", "the house", "everywhere", "entire house", "house-wide", "house wide", "general", "all"];
export const EVERY_ROOM = ["every room", "each room", "all rooms", "every space", "each space", "all spaces", "every room and space"];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const isWholeHouse = (s: string) => WHOLE_HOUSE.includes(norm(s));
export const isEveryRoom = (s: string) => EVERY_ROOM.includes(norm(s));

export const MAX_ITEM_POINTS = 500;

/**
 * Optional trailing GPP value on a task: "Clean toilet bowl [20]", "Clean toilet bowl (20 GPP)" or "Clean toilet bowl | 20".
 * Only a TRAILING number counts: "(top and bottom)" or "Wipe 3 shelves" are left alone, and a bare "(20)" is not a value.
 */
export function extractPoints(task: string): { text: string; points: number | null } {
  const m = /^(.*?\S)\s*(?:\[\s*(\d{1,4})\s*(?:gpp|pts|points)?\s*\]|\(\s*(\d{1,4})\s*(?:gpp|pts|points)\s*\)|\|\s*(\d{1,4})\s*(?:gpp|pts|points)?)\s*\.?\s*$/i.exec(task.trim());
  if (!m) return { text: task.trim(), points: null };
  return { text: m[1].trim(), points: Math.min(MAX_ITEM_POINTS, Number(m[2] ?? m[3] ?? m[4])) };
}

/** Optional trailing "(after: Clip claws)": the task should be done after another chore or checklist item. */
export function extractAfter(task: string): { text: string; after: string | null } {
  const m = /^(.*?\S)\s*\(\s*after\s*:\s*([^()]+?)\s*\)\s*((?:\[[^\]]*\]|\|\s*\d.*)?)\s*\.?\s*$/i.exec(task.trim());
  if (!m) return { text: task.trim(), after: null };
  return { text: `${m[1]} ${m[3]}`.trim(), after: m[2].trim() };
}

/** Strips values off a list of tasks; `points` is keyed by lower-cased task text. */
export function tasksWithPoints(tasks: string[]): { tasks: string[]; points: Record<string, number> } {
  const points: Record<string, number> = {};
  const out = tasks.map((t) => {
    const x = extractPoints(t);
    if (x.points != null && x.text) points[x.text.toLowerCase()] = x.points;
    return x.text || t;
  });
  return { tasks: out, points };
}

export interface ImportRow {
  /** heading text as written; "" = whole house */
  space: string;
  schedule: ParsedSchedule;
  tasks: string[];
  /** GPP value per task (key = lower-cased task text), when the text gave one */
  points?: Record<string, number>;
  /** "(after: …)" per task (key = lower-cased task text) */
  after?: Record<string, string>;
  assignee?: string;
  minutes?: number;
  notes?: string;
  line: number;
  /** the frequency came from the default, not from the text */
  assumed?: boolean;
}
export interface ImportWarning {
  line: number;
  text: string;
  reason: string;
}
export interface ParseResult {
  rows: ImportRow[];
  warnings: ImportWarning[];
}

/** Split on , or ; but not inside parentheses. */
export function splitTasks(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === ";") && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((t) => t.replace(/^\s*(?:and|&)\s+/i, "").trim().replace(/[.]+$/, "")).filter(Boolean).map((t) => t[0].toUpperCase() + t.slice(1));
}

/** Minimal CSV: quotes, escaped quotes, commas or tabs. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const delim = text.split(/\r?\n/, 1)[0].includes("\t") ? "\t" : ",";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export const looksLikeCsv = (text: string) => {
  const first = text.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const cols = first.toLowerCase().split(/[,\t]/).map((c) => c.trim().replace(/"/g, ""));
  return cols.includes("task") && cols.includes("frequency") && (cols.includes("space") || cols.includes("room") || cols.includes("area"));
};

function parseCsvRows(text: string): ParseResult {
  const table = parseCsv(text);
  const head = table[0].map((c) => c.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iSpace = col("space", "room", "area"), iTask = col("task", "tasks", "chore"), iFreq = col("frequency", "freq", "schedule"), iDay = col("day"), iWho = col("assignee", "who"), iMin = col("minutes", "min", "time"), iNotes = col("notes", "note");
  const rows: ImportRow[] = [];
  const warnings: ImportWarning[] = [];
  table.slice(1).forEach((r, k) => {
    const line = k + 2;
    const get = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const { tasks, points } = tasksWithPoints(splitTasks(get(iTask)));
    const freqText = `${get(iFreq)}${get(iDay) ? ` (${get(iDay)})` : ""}`;
    if (tasks.length === 0) return void warnings.push({ line, text: r.join(","), reason: "No task on this row" });
    const schedule = parseFrequency(freqText) ?? (get(iDay) ? null : null);
    if (!schedule) return void warnings.push({ line, text: r.join(","), reason: `Couldn't read the frequency "${get(iFreq)}"` });
    const minutes = get(iMin) && /^\d+$/.test(get(iMin)) ? Number(get(iMin)) : undefined;
    rows.push({ space: get(iSpace), schedule, tasks, points, assignee: get(iWho) || undefined, minutes, notes: get(iNotes) || undefined, line });
  });
  return { rows, warnings };
}

const BULLET = /^(?:[-*•–]|\d+[.)])\s+/;
const isBullet = (t: string) => BULLET.test(t);
const tidyTask = (t: string) => {
  const x = t.trim().replace(/[.]+$/, "").trim();
  return x ? x[0].toUpperCase() + x.slice(1) : "";
};

export interface ParseOptions {
  /** frequency for bullet tasks that sit under a heading with no frequency line (default "weekly") */
  defaultFrequency?: string;
}

/** First ":" outside parentheses, or -1. */
function colonAt(t: string): number {
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "(") depth++;
    else if (t[i] === ")") depth = Math.max(0, depth - 1);
    else if (t[i] === ":" && depth === 0) return i;
  }
  return -1;
}

export function parseChoreText(text: string, opts: ParseOptions = {}): ParseResult {
  if (looksLikeCsv(text)) return parseCsvRows(text);
  const defaultSchedule = parseFrequency(opts.defaultFrequency ?? "weekly") ?? parseFrequency("weekly")!;
  const rows: ImportRow[] = [];
  const warnings: ImportWarning[] = [];
  const lines = text.split(/\r?\n/).map((raw, k) => ({ raw, t: raw.trim(), line: k + 1 })).filter((l) => l.t);
  let space = "";
  /** a "weekly:" line with nothing after it: the bullets that follow use it */
  let current: { schedule: ParsedSchedule; line: number; used: boolean; text: string } | null = null;
  const closeCurrent = () => {
    if (current && !current.used) warnings.push({ line: current.line, text: current.text, reason: "A frequency with no tasks under it" });
    current = null;
  };
  const addRow = (schedule: ParsedSchedule, tasks: string[], line: number, assumed = false) => {
    const afterOf = tasks.map((t) => extractAfter(t.trim().replace(/[.]+$/, "")));
    const split = tasksWithPoints(afterOf.map((a) => a.text));
    const clean = split.tasks.map(tidyTask).filter(Boolean);
    const points: Record<string, number> = {};
    for (const [k, v] of Object.entries(split.points)) points[tidyTask(k).toLowerCase()] = v;
    const after: Record<string, string> = {};
    split.tasks.forEach((t, i) => { if (afterOf[i].after && tidyTask(t)) after[tidyTask(t).toLowerCase()] = afterOf[i].after as string; });
    if (clean.length) rows.push({ space, schedule, tasks: clean, points, ...(Object.keys(after).length ? { after } : {}), line, assumed });
  };
  lines.forEach(({ raw, t, line }, i) => {
    const heading = /^#{1,4}\s*(.+?)\s*#*$/.exec(t);
    if (heading) {
      closeCurrent();
      space = isWholeHouse(heading[1].replace(/:\s*$/, "")) ? "" : heading[1].replace(/:\s*$/, "").trim();
      return;
    }
    const bullet = isBullet(t);
    const body = bullet ? t.replace(BULLET, "").trim() : t;
    const idx = colonAt(body);
    if (idx >= 0) {
      const left = body.slice(0, idx).trim();
      const right = body.slice(idx + 1).trim();
      const lf = parseFrequency(left);
      if (lf && right) {
        // inline "freq: a, b, c": the only place commas and semicolons separate tasks
        addRow(lf, splitTasks(right), line);
        return;
      }
      if (lf && !right) {
        closeCurrent();
        current = { schedule: lf, line, used: false, text: raw.trim() };
        return;
      }
      if (!lf && right) {
        const rf = parseFrequency(right);
        if (rf && !bullet) return void addRow(rf, splitTasks(left), line); // "wash mats: every 2 weeks"
      }
      if (!bullet && !right) {
        // "Kitchen:" is a heading
        closeCurrent();
        space = isWholeHouse(left) ? "" : left;
        return;
      }
    }
    if (bullet) {
      if (current) {
        current.used = true;
        addRow(current.schedule, [body], line);
      } else addRow(defaultSchedule, [body], line, true);
      return;
    }
    // a plain line: a frequency on its own, a heading followed by bullets, or garbage
    const alone = parseFrequency(body);
    if (alone) {
      closeCurrent();
      current = { schedule: alone, line, used: false, text: raw.trim() };
      return;
    }
    const next = lines[i + 1];
    if (next && isBullet(next.t)) {
      closeCurrent();
      space = isWholeHouse(body) ? "" : body;
      return;
    }
    warnings.push({ line, text: raw.trim(), reason: idx < 0 ? "No frequency found (expected \"weekly: task, task\", or bullets under a frequency)" : `Couldn't read the frequency "${body.slice(0, idx).trim()}"` });
  });
  closeCurrent();
  return { rows, warnings };
}

/* ---------------- rows -> proposed chores ---------------- */

export interface KnownSpace {
  id: number;
  name: string;
  kind: "house" | "external" | "space";
}
export interface KnownChore {
  id: number;
  title: string;
  roomId: number | null;
  checklist: { id: string; text: string; spaceId?: number | null; points?: number | null }[];
}
export interface PlanOptions {
  /** one chore per task instead of one checklist chore per space + frequency */
  onePerTask?: boolean;
  /** spaces a "## Every room" heading expands into (ids of existing spaces) */
  everyRoomSpaceIds?: number[];
}
/** What an "(after: …)" pointed at: another proposed chore (by key) or an existing one; null = nothing matched. */
export type AfterRef = { type: "proposed"; key: string; itemText?: string } | { type: "existing"; choreId: number; itemId?: string };
export interface AfterSpec {
  text: string;
  ref: AfterRef | null;
}

export interface ProposedChore {
  /** stable across previews of the same text, used to apply row edits and un-ticks */
  key: string;
  title: string;
  space: { id: number | null; name: string; isNew: boolean };
  schedule: ParsedSchedule;
  scheduleText: string;
  checklist: { text: string; spaceId?: number | null; points?: number | null; after?: AfterSpec }[];
  /** "(after: …)" on a single-task chore */
  after?: AfterSpec;
  /** value for a chore with no checklist (a single task) */
  points?: number | null;
  category: "cleaning" | "maintenance" | "yard" | "seasonal";
  assignee?: string;
  minutes?: number;
  notes?: string;
  /** an existing chore with the same space and title */
  duplicate: { choreId: number; missing: string[] } | null;
  line: number;
  /** "frequency assumed": the text gave none, so the default was used */
  frequencyAssumed: boolean;
}
export interface Plan {
  chores: ProposedChore[];
  newSpaces: string[];
  warnings: ImportWarning[];
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const guessCategory = (tasks: string[], s: ParsedSchedule): ProposedChore["category"] => {
  const t = tasks.join(" ").toLowerCase();
  if (/\b(lawn|mow|yard|garden|leaf|leaves|snow|weed|hedge|prune)\b/.test(t)) return "yard";
  if (/\b(filter|hvac|smoke|detector|battery|batteries|inspect|replace|service|repair|gutter|furnace|boiler|water heater|flush|test)\b/.test(t)) return "maintenance";
  if (s.activeMonths.length > 0) return "seasonal";
  return "cleaning";
};

/** Space name to a canonical, matchable form ("the upstairs bathroom" == "Upstairs bathroom"). */
const spaceNorm = (s: string) => norm(s).replace(/^the /, "");

export function planImport(parsed: ParseResult, known: KnownSpace[], existing: KnownChore[], opts: PlanOptions = {}): Plan {
  const warnings = [...parsed.warnings];
  const findSpace = (name: string) => known.find((k) => spaceNorm(k.name) === spaceNorm(name) && k.kind !== "external");
  const everyIds = new Set(opts.everyRoomSpaceIds ?? known.filter((k) => k.kind === "space").map((k) => k.id));
  // group by space + schedule (rows with the same pair merge into one chore)
  type G = { spaceRaw: string; every: boolean; schedule: ParsedSchedule; tasks: string[]; points: Record<string, number>; after: Record<string, string>; assignee?: string; minutes?: number; notes?: string; line: number; assumed: boolean };
  const groups = new Map<string, G>();
  for (const r of parsed.rows) {
    const every = isEveryRoom(r.space);
    const spaceRaw = every ? "Every room" : isWholeHouse(r.space) ? "" : r.space;
    const key = `${spaceNorm(spaceRaw)}|${scheduleKey(r.schedule)}`;
    const g = groups.get(key);
    if (g) {
      for (const t of r.tasks) if (!g.tasks.some((x) => x.toLowerCase() === t.toLowerCase())) g.tasks.push(t);
      for (const [k, v] of Object.entries(r.points ?? {})) g.points[k] ??= v;
      for (const [k, v] of Object.entries(r.after ?? {})) g.after[k] ??= v;
      g.assignee ??= r.assignee; g.minutes ??= r.minutes; g.notes ??= r.notes; g.assumed = g.assumed && !!r.assumed;
    } else groups.set(key, { spaceRaw, every, schedule: r.schedule, tasks: [...r.tasks], points: { ...(r.points ?? {}) }, after: { ...(r.after ?? {}) }, assignee: r.assignee, minutes: r.minutes, notes: r.notes, line: r.line, assumed: !!r.assumed });
  }
  const chores: ProposedChore[] = [];
  const newSpaces = new Map<string, string>();
  const seenTitles = new Set<string>();
  let n = 0;
  for (const g of groups.values()) {
    const found = g.every ? undefined : g.spaceRaw ? findSpace(g.spaceRaw) : undefined;
    const spaceInfo = g.every || !g.spaceRaw ? { id: null, name: g.every ? "Every room" : "Whole house", isNew: false } : found ? { id: found.id, name: found.name, isNew: false } : { id: null, name: cap(g.spaceRaw), isNew: true };
    if (spaceInfo.isNew) newSpaces.set(spaceNorm(spaceInfo.name), spaceInfo.name);
    const label = freqLabel(g.schedule);
    const category = guessCategory(g.tasks, g.schedule);
    const prefix = g.every || !g.spaceRaw ? (g.every ? "Every room" : "") : spaceInfo.name;
    const pts = (t: string) => g.points[t.toLowerCase()] ?? null;
    const aft = (t: string): { after?: AfterSpec } => (g.after[t.toLowerCase()] ? { after: { text: g.after[t.toLowerCase()], ref: null } } : {});
    const make = (title: string, items: { text: string; spaceId?: number | null; points?: number | null; after?: AfterSpec }[], points: number | null = null, after?: AfterSpec): ProposedChore => {
      const dupe = existing.find((c) => (c.roomId ?? null) === spaceInfo.id && !spaceInfo.isNew && c.title.trim().toLowerCase() === title.toLowerCase());
      const have = new Set((dupe?.checklist ?? []).map((i) => i.text.trim().toLowerCase()));
      return {
        key: `${n++}:${spaceNorm(spaceInfo.name)}:${title.toLowerCase()}`,
        title, space: spaceInfo, schedule: g.schedule, scheduleText: scheduleText(g.schedule), checklist: items, ...(points != null ? { points } : {}), ...(after ? { after } : {}), category, assignee: g.assignee, minutes: g.minutes, notes: g.notes,
        duplicate: dupe ? { choreId: dupe.id, missing: items.filter((i) => !have.has(i.text.trim().toLowerCase())).map((i) => i.text) } : null,
        line: g.line,
        frequencyAssumed: g.assumed,
      };
    };
    const push = (c: ProposedChore) => {
      const sig = `${c.space.id ?? c.space.name}|${c.title.toLowerCase()}`;
      if (seenTitles.has(sig)) return void warnings.push({ line: c.line, text: c.title, reason: "Same space and title as another row in this list; skipped the repeat" });
      seenTitles.add(sig);
      chores.push(c);
    };
    if (g.every) {
      // one checklist item per chosen space for each task (house-wide chore)
      const targets = known.filter((k) => k.kind === "space" && everyIds.has(k.id));
      if (targets.length === 0) { warnings.push({ line: g.line, text: g.tasks.join(", "), reason: "\"Every room\" needs at least one space to expand into" }); continue; }
      const items = g.tasks.flatMap((t) => targets.map((s) => ({ text: `${t} (${s.name})`, spaceId: s.id, points: pts(t), ...aft(t) })));
      push(make(`Every room — ${label} clean`, items));
    } else if (g.tasks.length === 1 || opts.onePerTask) {
      for (const t of g.tasks) push(make(prefix ? `${prefix} — ${t}` : t, [], pts(t), aft(t).after));
    } else {
      push(make(`${prefix || "Whole house"} — ${label} clean`, g.tasks.map((t) => ({ text: t, points: pts(t), ...aft(t) }))));
    }
  }
  resolveAfters(chores, existing, warnings);
  return { chores, newSpaces: [...newSpaces.values()], warnings };
}

const lc = (s: string) => s.trim().toLowerCase();
/** A chore matches "Clip claws" by its whole title or by the part after the space prefix ("Pets — Clip claws"). */
const titleMatches = (title: string, q: string) => lc(title) === q || lc(title.split(" — ").pop() ?? "") === q;

/**
 * Resolve each "(after: …)" to a chore or checklist item: case-insensitive, chores before items, proposed chores before existing.
 * What matches nothing stays on the task (it is NOT dropped) and gets a preview warning.
 */
function resolveAfters(chores: ProposedChore[], existing: KnownChore[], warnings: ImportWarning[]) {
  const find = (text: string, self: ProposedChore): AfterRef | null => {
    const q = lc(text);
    const others = chores.filter((c) => c !== self);
    const ch = others.find((c) => titleMatches(c.title, q));
    if (ch) return { type: "proposed", key: ch.key };
    const ex = existing.find((c) => titleMatches(c.title, q));
    if (ex) return { type: "existing", choreId: ex.id };
    for (const c of others) { const it = c.checklist.find((i) => lc(i.text) === q); if (it) return { type: "proposed", key: c.key, itemText: it.text }; }
    for (const c of existing) { const it = c.checklist.find((i) => lc(i.text) === q); if (it) return { type: "existing", choreId: c.id, itemId: it.id }; }
    return null;
  };
  for (const c of chores) {
    const specs: { spec: AfterSpec; what: string }[] = [];
    if (c.after) specs.push({ spec: c.after, what: c.title });
    for (const i of c.checklist) if (i.after) specs.push({ spec: i.after, what: i.text });
    for (const { spec, what } of specs) {
      spec.ref = find(spec.text, c);
      if (!spec.ref) warnings.push({ line: c.line, text: what, reason: `"(after: ${spec.text})" matches no chore or checklist item, so "${what}" will be added without it` });
    }
  }
}

/** Guess a space type (for the icon) from its name. */
export function guessSpaceType(name: string): "bathroom" | "kitchen" | "living" | "bedroom" | "outdoor" | "utility" | "other" {
  const n = name.toLowerCase();
  if (/bath|toilet|powder|wc|shower/.test(n)) return "bathroom";
  if (/kitchen|pantry/.test(n)) return "kitchen";
  if (/living|family|game|den|lounge|dining|office|library/.test(n)) return "living";
  if (/bed|guest room|nursery/.test(n)) return "bedroom";
  if (/yard|garden|porch|patio|deck|lawn|driveway|outdoor|balcony/.test(n)) return "outdoor";
  if (/garage|basement|laundry|utility|attic|closet|hall|stair|entry|mudroom/.test(n)) return "utility";
  return "other";
}

/**
 * Merge: add checklist items the existing chore doesn't have yet (by text, case-insensitive). An existing item that has
 * no value of its own picks up the imported one; an item that already has a value is never changed.
 */
export function mergeChecklist<T extends { text: string; points?: number | null }>(existing: T[], incoming: { text: string; spaceId?: number | null; points?: number | null }[], makeItem: (i: { text: string; spaceId?: number | null; points?: number | null }) => T): T[] {
  const byText = new Map(incoming.map((i) => [i.text.trim().toLowerCase(), i]));
  const have = new Set(existing.map((i) => i.text.trim().toLowerCase()));
  const updated = existing.map((e) => {
    const inc = byText.get(e.text.trim().toLowerCase());
    return inc?.points != null && e.points == null ? { ...e, points: inc.points } : e;
  });
  const add = incoming.filter((i) => !have.has(i.text.trim().toLowerCase())).map(makeItem);
  return [...updated, ...add];
}
