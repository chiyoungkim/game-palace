/** Whole number in [min, max], or `fallback` when the input is not a finite number (NaN, "", "abc", Infinity). */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
/** Like clampInt but returns null for an empty or unusable input (for optional fields such as power/toughness). */
export function optInt(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : null;
}
