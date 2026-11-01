import { createHash } from "node:crypto";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { notifyAdmins } from "./notify";

export type ErrorSource = "server" | "client" | "cron" | "sync" | "backup";

export const MAX_MESSAGE = 500;
export const MAX_STACK = 4000;
export const MAX_CLIENT_PAYLOAD = 4096;
export const ALERT_THROTTLE_MS = 3600_000;

/** Remove anything that looks like personal data or a secret before it is stored, shown, emailed or hashed. */
export function scrub(text: string): string {
  return String(text ?? "")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi, (m) => m.split("//")[0] + "//[redacted]@") // user:pass@host
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [token]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, "[token]") // JWT
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/([?&](?:token|key|secret|code|state|sig|signature|access_token|refresh_token|api_key|apikey)=)[^&\s)'"]+/gi, "$1[redacted]")
    .replace(/\b(token|secret|password|passwd|api[_-]?key|authorization|cookie|session|gp_session)\b(\s*[=:]\s*)[^\s,;&)'"]+/gi, "$1$2[redacted]")
    .replace(/\b(?:sk|pk|re|rk|ya29|gho|ghp|vercel_blob_rw)[-_][A-Za-z0-9_-]{12,}/g, "[token]")
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, "[hex]")
    .replace(/\b[A-Za-z0-9+_-]{40,}={0,2}/g, "[secret]");
}

const cap = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** The first stack frame that is application code, without line/column numbers so rebuilds don't change the fingerprint. */
export function topFrame(stack: string | null | undefined): string {
  if (!stack) return "";
  const frames = stack.split("\n").map((l) => l.trim()).filter((l) => /^at\s/.test(l));
  const mine = frames.find((f) => !/node_modules|node:internal|\(node:|next\/dist|webpack-internal/.test(f)) ?? frames[0] ?? "";
  return mine.replace(/^at\s+/, "").replace(/(:\d+){1,2}\)?$/, "").replace(/\?[^\s)]*/, "").replace(/\/[^\s(]*\//g, "/").slice(0, 160);
}

/** Message normalized so ids, counts and hashes don't create a new fingerprint each time. */
export const normalizeMessage = (m: string) => scrub(m).replace(/\b\d+\b/g, "N").replace(/\s+/g, " ").trim().slice(0, 300);

export function fingerprint(i: { message: string; stack?: string | null; route?: string | null }): string {
  const route = (i.route ?? "").split("?")[0].replace(/\/\d+(?=\/|$)/g, "/:id");
  return createHash("sha256").update([normalizeMessage(i.message), topFrame(i.stack), route].join("\n")).digest("hex").slice(0, 32);
}

/** Alert on first occurrence, when it recurs after being resolved, otherwise at most once per hour. */
export function shouldAlert(existing: { resolvedAt: Date | null; lastAlertedAt: Date | null } | null, now: Date = new Date()): boolean {
  if (!existing) return true;
  if (existing.resolvedAt) return true;
  if (!existing.lastAlertedAt) return true;
  return now.getTime() - existing.lastAlertedAt.getTime() >= ALERT_THROTTLE_MS;
}

export interface ErrorInput {
  source: ErrorSource;
  message: string;
  stack?: string | null;
  route?: string | null;
  userId?: number | null;
}

/** Errors that are expected control flow, not bugs. */
export function isIgnorable(message: string, digest?: string | null): boolean {
  return /^NEXT_(REDIRECT|NOT_FOUND|HTTP_ERROR_FALLBACK)/.test(digest ?? "") || /^NEXT_(REDIRECT|NOT_FOUND)/.test(message) || message === "Forbidden";
}

let reporting = false;

/**
 * Record an error (grouped by fingerprint) and alert admins when due. NEVER throws and never recurses:
 * a failure inside the reporter is swallowed (it must not take down the request it is reporting on).
 */
export async function reportError(input: ErrorInput, now: Date = new Date()): Promise<{ fingerprint: string; alerted: boolean } | null> {
  if (reporting) return null;
  reporting = true;
  try {
    const message = cap(scrub(input.message || "Unknown error"), MAX_MESSAGE);
    const stack = input.stack ? cap(scrub(input.stack), MAX_STACK) : null;
    const route = input.route ? scrub(input.route.split("?")[0]).slice(0, 200) : null;
    const fp = fingerprint({ message, stack, route });
    const db = await getDb();
    const existing = (await db.select().from(schema.appErrors).where(eq(schema.appErrors.fingerprint, fp)))[0] ?? null;
    const alert = shouldAlert(existing, now);
    if (!existing) {
      await db.insert(schema.appErrors).values({ fingerprint: fp, source: input.source, message, stack, route, userId: input.userId ?? null, lastSeen: now, firstSeen: now, lastAlertedAt: alert ? now : null }).onConflictDoNothing();
    } else {
      await db.update(schema.appErrors).set({ count: sql`${schema.appErrors.count} + 1`, lastSeen: now, resolvedAt: null, message, stack: stack ?? existing.stack, lastAlertedAt: alert ? now : existing.lastAlertedAt }).where(eq(schema.appErrors.id, existing.id));
    }
    if (alert) {
      try {
        await notifyAdmins({
          kind: "error",
          category: "alerts",
          title: `Game Palace error: ${cap(message, 80)}`,
          body: [`Where: ${route ?? input.source} (${input.source})`, existing?.resolvedAt ? "This had been marked resolved and has come back." : existing ? `Seen ${existing.count + 1} times.` : "First time this has happened."].join("\n"),
          href: "/settings/errors",
          dedupeKey: `error:${fp}:${now.getTime()}`,
        });
      } catch {
        /* alerting must never fail the caller */
      }
    }
    return { fingerprint: fp, alerted: alert };
  } catch {
    return null;
  } finally {
    reporting = false;
  }
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : "Unknown error");
export const errorStack = (e: unknown) => (e instanceof Error ? e.stack ?? null : null);

/** Run `fn`; on failure report it (source/route) and rethrow. For route handlers, cron, sync and backups. */
export async function withErrorReporting<T>(source: ErrorSource, route: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!isIgnorable(errorMessage(e), (e as { digest?: string })?.digest)) await reportError({ source, route, message: errorMessage(e), stack: errorStack(e) });
    throw e;
  }
}

/** One isolated daily job: its failure is reported (source cron) and never stops the others. */
export async function runJob<T>(name: string, fn: () => Promise<T>, source: ErrorSource = "cron"): Promise<{ name: string; ok: boolean; value?: T; error?: string }> {
  try {
    return { name, ok: true, value: await fn() };
  } catch (e) {
    await reportError({ source, route: `cron:${name}`, message: `Daily job "${name}" failed: ${errorMessage(e)}`, stack: errorStack(e) });
    return { name, ok: false, error: errorMessage(e) };
  }
}

// ---- admin-only reads ----
export const unresolvedErrorCount = async (): Promise<number> => {
  const db = await getDb();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.appErrors).where(isNull(schema.appErrors.resolvedAt));
  return n;
};
export const errorsLast24h = async (now: Date = new Date()): Promise<number> => {
  const db = await getDb();
  const [{ n }] = await db.select({ n: sql<number>`coalesce(sum(${schema.appErrors.count}),0)::int` }).from(schema.appErrors).where(gte(schema.appErrors.lastSeen, new Date(now.getTime() - 86400_000)));
  return n;
};
export const listErrors = async () => {
  const db = await getDb();
  return db.select().from(schema.appErrors).orderBy(desc(schema.appErrors.lastSeen));
};
export const resolveError = async (id: number) => {
  const db = await getDb();
  await db.update(schema.appErrors).set({ resolvedAt: new Date() }).where(and(eq(schema.appErrors.id, id), isNull(schema.appErrors.resolvedAt)));
};
export const resolveAllErrors = async () => {
  const db = await getDb();
  await db.update(schema.appErrors).set({ resolvedAt: new Date() }).where(isNull(schema.appErrors.resolvedAt));
};

/** Per-user limit for the client reporter: 20 reports an hour. */
export async function allowClientReport(userId: number, now: Date = new Date(), max = 20): Promise<boolean> {
  const db = await getDb();
  const since = new Date(now.getTime() - 3600_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.userActions).where(and(eq(schema.userActions.userId, userId), eq(schema.userActions.kind, "client-error"), gte(schema.userActions.createdAt, since)));
  if (n >= max) return false;
  await db.insert(schema.userActions).values({ userId, kind: "client-error" });
  return true;
}
