import { fmt } from "./time";

export function fmtRange(a: Date, b: Date, tz: string): string {
  const sameYear = fmt(a, tz, "yyyy") === fmt(b, tz, "yyyy");
  return `${fmt(a, tz, sameYear ? "EEE MMM d, h:mm a" : "EEE MMM d yyyy, h:mm a")} → ${fmt(b, tz, "EEE MMM d, h:mm a")}`;
}
export const fmtShort = (d: Date, tz: string) => fmt(d, tz, "EEE MMM d, h:mm a");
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
