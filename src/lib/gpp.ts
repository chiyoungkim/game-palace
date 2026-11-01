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
}

const clamp = (n: number) => Math.max(0, Math.min(10_000, Math.round(n)));

export const modeOf = (s: Pick<PointsSettings, "pointsMode">): PointsMode => (s.pointsMode === "per_chore" ? "per_chore" : "per_item");

/** What one checklist tick earns (per_item mode only; per_chore ticks earn nothing). */
export function tickPoints(s: PointsSettings, c: ChorePoints): number {
  return modeOf(s) === "per_item" ? clamp(c.pointsPerItem ?? s.defaultPoints) : 0;
}

/**
 * What marking a chore Done is worth, given how many checklist items were already ticked.
 * per_chore: the chore's points (or the default). per_item: the items not yet credited by ticks; a chore with no checklist is one item.
 */
export function donePoints(s: PointsSettings, c: ChorePoints, alreadyTicked: number): number {
  if (modeOf(s) === "per_chore") return clamp(c.points ?? s.defaultPoints);
  const each = clamp(c.pointsPerItem ?? s.defaultPoints);
  const remaining = c.checklistLength > 0 ? Math.max(0, c.checklistLength - alreadyTicked) : 1;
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
