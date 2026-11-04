/** Game Palace Points: pure rules. The ledger (gpp_ledger) is append-only; balance = sum of delta. */

export type PointsMode = "per_item" | "per_chore";
export interface PointsSettings {
  pointsMode: string;
  defaultPoints: number;
  gppCleaningPoints?: Record<string, number> | null;
}
export interface ChorePoints {
  points: number | null;
  pointsPerItem: number | null;
  checklistLength: number;
  /** the checklist itself, when known: lets each item carry its own value */
  checklist?: { id: string; points?: number | null }[];
}

const clamp = (n: number) => Math.max(0, Math.min(10_000, Math.round(n)));

export const modeOf = (s: Pick<PointsSettings, "pointsMode">): PointsMode => (s.pointsMode === "per_chore" ? "per_chore" : "per_item");

/** What one checklist item is worth: its own value, else the chore's per-item value, else the house default. */
export function itemValue(s: PointsSettings, c: Pick<ChorePoints, "pointsPerItem">, item?: { points?: number | null } | null): number {
  return clamp(item?.points ?? c.pointsPerItem ?? s.defaultPoints);
}

/** What one checklist tick earns (per_item mode only; per_chore ticks earn nothing). */
export function tickPoints(s: PointsSettings, c: ChorePoints, item?: { points?: number | null } | null): number {
  return modeOf(s) === "per_item" ? itemValue(s, c, item) : 0;
}

/** Everything a chore can pay in one go ("This chore is worth 85 GPP"). */
export function choreTotal(s: PointsSettings, c: ChorePoints): number {
  if (modeOf(s) === "per_chore") return clamp(c.points ?? s.defaultPoints);
  if (!c.checklist || c.checklist.length === 0) return clamp(c.points ?? c.pointsPerItem ?? s.defaultPoints);
  return c.checklist.reduce((n, i) => n + itemValue(s, c, i), 0);
}

/**
 * What marking a chore Done is worth, given how many checklist items were already ticked.
 * per_chore: the chore's points (or the default). per_item: the items not yet credited by ticks; a chore with no checklist is one item.
 */
export function donePoints(s: PointsSettings, c: ChorePoints, alreadyTicked: number | string[]): number {
  if (modeOf(s) === "per_chore") return clamp(c.points ?? s.defaultPoints);
  if (c.checklistLength === 0) return clamp(c.points ?? c.pointsPerItem ?? s.defaultPoints); // no checklist: the chore itself is the one item
  if (Array.isArray(alreadyTicked) && c.checklist && c.checklist.length > 0) {
    // the items not yet ticked, each at its own value
    const done = new Set(alreadyTicked);
    return c.checklist.filter((i) => !done.has(i.id)).reduce((n, i) => n + itemValue(s, c, i), 0);
  }
  const count = Array.isArray(alreadyTicked) ? alreadyTicked.length : alreadyTicked;
  const each = clamp(c.pointsPerItem ?? s.defaultPoints);
  const remaining = c.checklistLength > 0 ? Math.max(0, c.checklistLength - count) : 1;
  return remaining * each;
}

/** Guest cleaning tasks: one task is worth the per-kind override or the default, in both modes. */
export function cleaningPoints(s: PointsSettings, kind: string): number {
  const o = s.gppCleaningPoints?.[kind];
  return clamp(typeof o === "number" ? o : s.defaultPoints);
}

export interface LedgerLike {
  userId: number;
  delta: number;
  kind: string;
  createdAt: Date;
}
export const balanceOf = (rows: Pick<LedgerLike, "delta">[]) => rows.reduce((n, r) => n + r.delta, 0);
/** Points earned (earn rows net of reversals) since a moment. Spends and adjustments are not "earned". */
export const earnedSince = (rows: LedgerLike[], since: Date | null) =>
  rows.filter((r) => (r.kind === "earn" || r.kind === "reversal") && (!since || r.createdAt >= since)).reduce((n, r) => n + r.delta, 0);

export function canSpend(balance: number, amount: number, allowNegative: boolean): boolean {
  return amount > 0 && (allowNegative || balance - amount >= 0);
}

/** "Pick next game night game — 100" or "Pizza night: 50 GPP" per line. */
export function parseRewards(text: string): { name: string; cost: number }[] {
  const out: { name: string; cost: number }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.trim().match(/^(.*?)\s*(?:[—–-]|:|\|)\s*(\d{1,6})\s*(?:gpp|pts|points)?\s*$/i);
    if (m && m[1].trim()) out.push({ name: m[1].trim().slice(0, 100), cost: Number(m[2]) });
    if (out.length >= 30) break;
  }
  return out;
}
export const rewardsText = (r: { name: string; cost: number }[]) => r.map((x) => `${x.name} — ${x.cost}`).join("\n");

/** Net points per user for rows that share one source (used to move a credit). */
export function netByUser(rows: { userId: number; delta: number }[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const r of rows) m.set(r.userId, (m.get(r.userId) ?? 0) + r.delta);
  return m;
}
