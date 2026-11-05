import { fmt } from "./time";

/** Complexity shown with one decimal: 2.45 -> "2.5" (weights are 1-5). */
export const fmtComplexity = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

export function fmtRange(a: Date, b: Date, tz: string): string {
  const sameYear = fmt(a, tz, "yyyy") === fmt(b, tz, "yyyy");
  return `${fmt(a, tz, sameYear ? "EEE MMM d, h:mm a" : "EEE MMM d yyyy, h:mm a")} → ${fmt(b, tz, "EEE MMM d, h:mm a")}`;
}
export const fmtShort = (d: Date, tz: string) => fmt(d, tz, "EEE MMM d, h:mm a");
/** "Nov 3–5" (or "Nov 28–Dec 2"). */
export function fmtRangeShort(a: Date, b: Date, tz: string): string {
  const am = fmt(a, tz, "MMM");
  const bm = fmt(b, tz, "MMM");
  const ad = fmt(a, tz, "d");
  const bd = fmt(b, tz, "d");
  if (fmt(a, tz, "yyyy-MM-dd") === fmt(b, tz, "yyyy-MM-dd")) return `${am} ${ad}`;
  return am === bm ? `${am} ${ad}–${bd}` : `${am} ${ad}–${bm} ${bd}`;
}
export const fmtDay = (d: Date, tz: string) => fmt(d, tz, "EEE MMM d");

export function nights(a: Date, b: Date): number {
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000));
}

/** Deterministic hue from a string (for generated game boxes). */
export function hueOf(s: string): number {
  let h = 7;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
