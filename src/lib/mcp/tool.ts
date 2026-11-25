import type { z } from "zod";
import { fmt, parseLocalInput, shiftDayKey } from "@/lib/time";

/** A message safe to show Claude (and the person) when a tool cannot do what was asked. */
export class ToolError extends Error {}

export interface Ctx {
  userId: number;
  userName: string;
  tz: string;
  now: Date;
  /** set by the house assistant (the connector is always an admin) */
  role?: "admin" | "visitor";
}

export interface Annotations { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }

export interface ToolDef<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  write: boolean;
  annotations: Annotations;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: (args: any, ctx: Ctx) => Promise<unknown>;
}

const READ: Annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function readTool<S extends z.ZodRawShape>(d: { name: string; title: string; description: string; input: S; run: (args: z.infer<z.ZodObject<S>>, ctx: Ctx) => Promise<unknown> }): ToolDef<S> {
  return { ...d, write: false, annotations: READ };
}

export function writeTool<S extends z.ZodRawShape>(d: { name: string; title: string; description: string; input: S; idempotent?: boolean; destructive?: boolean; run: (args: z.infer<z.ZodObject<S>>, ctx: Ctx) => Promise<unknown> }): ToolDef<S> {
  const { idempotent = false, destructive = false, ...rest } = d;
  return { ...rest, write: true, annotations: { readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: false } };
}

/* ---------------- dates: always the house timezone, with ISO alongside ---------------- */

export const when = (d: Date | null | undefined, tz: string) => (d ? { iso: d.toISOString(), local: fmt(d, tz, "EEE MMM d, yyyy h:mm a") } : null);
export const dayLabel = (day: string, tz: string) => ({ day, local: fmt(parseLocalInput(day, tz), tz, "EEE MMM d, yyyy") });

/**
 * Accepts "2026-11-20" (start of that day), "2026-11-20T14:00" (house time zone) or a full ISO time with Z / an offset.
 */
export function parseInstant(raw: string, tz: string): Date {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?$/.test(s)) {
    try {
      return parseLocalInput(s, tz);
    } catch {
      throw new ToolError(`"${raw}" is not a valid date.`);
    }
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  throw new ToolError(`"${raw}" is not a valid date. Use yyyy-MM-dd, yyyy-MM-ddTHH:mm (house time) or a full ISO time.`);
}

/** from/to range; a date-only `to` includes that whole day. Max 400 days. */
export function parseRange(from: string, to: string, tz: string): { from: Date; to: Date } {
  const a = parseInstant(from, tz);
  const b = /^\d{4}-\d{2}-\d{2}$/.test(to.trim()) ? parseLocalInput(shiftDayKey(to.trim(), 1), tz) : parseInstant(to, tz);
  if (b <= a) throw new ToolError("`to` must be after `from`.");
  if (b.getTime() - a.getTime() > 400 * 86400_000) throw new ToolError("Please ask for 400 days or fewer at a time.");
  return { from: a, to: b };
}

export const DATE_HINT = "yyyy-MM-dd, or yyyy-MM-ddTHH:mm in the house time zone, or a full ISO time";
