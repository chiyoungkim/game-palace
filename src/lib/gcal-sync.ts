import { randomBytes, randomUUID } from "node:crypto";
import { after } from "next/server";
import { and, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { appUrl, safeEqual } from "./auth";
import { dueDaysWithin } from "./chores";
import { decryptString, encryptString, parseKey } from "./crypto";
import { ensureSettings, stayPlace } from "./data";
import { errorMessage, errorStack, reportError } from "./errors";
import { GoogleApiError, GoogleAuthError, GoogleGone, getCalendarClient, isGoogleStatus, type CalendarClient } from "./gcal-client";
import {
  allDayPayload, awayNote, classifyImportTitle, eventPayload, footerFor, fromGoogle, hashPayload, identityOf, keyFor, mapRecurrence, payloadRange,
  timedPayload, toGoogleBody, type DesiredItem, type GEvent, type ItemType,
} from "./gcal-map";
import { notifyAdmins } from "./notify";
import { expandEvents } from "./occurrences";
import { shiftDayKey, dayKey } from "./time";
import { attachGuests, guestNamesOf, joinNames } from "./stay-guests";

const DAY = 86400_000;
export const WINDOW_BACK_DAYS = 30;
export const WINDOW_FWD_DAYS = 180;
export const SCOPE_APP_CREATED = "https://www.googleapis.com/auth/calendar.app.created";
export const THROTTLE_MS = 5 * 60_000;
const LOCK_MS = 2 * 60_000;
const MAX_OPS = 90;

export type ConnectionRow = typeof schema.calendarConnections.$inferSelect;
type LinkRow = typeof schema.calendarEventLinks.$inferSelect;

export const appKey = () => parseKey(process.env.APP_ENCRYPTION_KEY, "APP_ENCRYPTION_KEY");
export const encryptToken = (t: string) => encryptString(t, appKey());
export const decryptToken = (t: string) => decryptString(t, appKey());
export const calendarSyncConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.APP_ENCRYPTION_KEY);
export const calendarRedirectUri = () => `${appUrl()}/api/google-calendar/callback`;
export const webhookAddress = () => `${appUrl()}/api/google-calendar/webhook`;

export async function getConnection(): Promise<ConnectionRow | null> {
  const db = await getDb();
  return (await db.select().from(schema.calendarConnections).limit(1))[0] ?? null;
}

/** Status and reason of a Google failure, for the log (null for anything that wasn't an answer from Google). */
export const googleErrorInfo = (e: unknown): { httpStatus: number | null; reason: string | null } => (e instanceof GoogleApiError ? { httpStatus: e.status, reason: e.reason } : { httpStatus: null, reason: null });

export async function syncLog(direction: "push" | "pull" | "system", action: string, itemKey: string | null, detail: string | null, ok = true, err?: unknown) {
  try {
    const db = await getDb();
    await db.insert(schema.calendarSyncLog).values({ direction, action, itemKey, detail: detail ? detail.slice(0, 400) : null, ok, ...(err ? googleErrorInfo(err) : {}) });
  } catch {
    /* logging never breaks a sync */
  }
}

async function pruneLog() {
  try {
    const db = await getDb();
    const [m] = await db.select({ id: sql<number>`coalesce(max(${schema.calendarSyncLog.id}), 0)` }).from(schema.calendarSyncLog);
    await db.delete(schema.calendarSyncLog).where(lt(schema.calendarSyncLog.id, (m?.id ?? 0) - 300));
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ desired state (app -> Google) */

export async function buildDesired(now: Date, includeChores: boolean): Promise<Map<string, DesiredItem>> {
  const db = await getDb();
  const settings = await ensureSettings();
  const tz = settings.timezone;
  const from = new Date(now.getTime() - WINDOW_BACK_DAYS * DAY);
  const to = new Date(now.getTime() + WINDOW_FWD_DAYS * DAY);
  const [stays, users, rooms, events, overrides, blocks, choreRows, comps] = await Promise.all([
    db.select().from(schema.stays).where(eq(schema.stays.status, "approved")).then((r) => attachGuests(r)),
    db.select().from(schema.users),
    db.select().from(schema.rooms).where(ne(schema.rooms.kind, "space")).then((r) => r as import("@/lib/data").Room[]),
    db.select().from(schema.events).where(eq(schema.events.status, "confirmed")),
    db.select().from(schema.eventOccurrenceOverrides),
    db.select().from(schema.hostAvailability),
    includeChores ? db.select().from(schema.chores).where(eq(schema.chores.active, true)) : Promise.resolve([]),
    includeChores ? db.select().from(schema.choreCompletions) : Promise.resolve([]),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const out = new Map<string, DesiredItem>();
  const add = (i: DesiredItem) => out.set(i.key, i);

  for (const s of stays) {
    if (s.departAt < from || s.arriveAt > to) continue;
    const extras = [
      s.bringingDog ? `Dog x${Math.max(1, s.dogCount)}` : null,
      s.pickupNeeded ? `Pickup: ${s.pickupDetails ?? "needed"}` : null,
      s.earlyCheckin ? "Early check-in" : null,
      s.lateCheckout ? "Late checkout" : null,
      s.hostNotes,
    ].filter(Boolean);
    add({
      key: keyFor.stay(s.id), type: "stay", id: s.id, occurrence: "", updatedAt: s.updatedAt,
      payload: timedPayload(`\u{1F6CF} ${firstNames(s, userById)} · ${stayPlace(s.roomId, roomById).label}`, extras.join("\n"), s.arriveAt, s.departAt),
    });
  }

  const ovByStart = new Map<string, Date>();
  for (const o of overrides) ovByStart.set(`${o.eventId}:${o.originalStart.getTime()}`, o.updatedAt);
  for (const o of expandEvents(events, overrides, { from, to }, tz)) {
    if (o.status === "cancelled") continue;
    const ou = ovByStart.get(`${o.event.id}:${o.originalStart.getTime()}`);
    const updatedAt = ou && ou > o.event.updatedAt ? ou : o.event.updatedAt;
    add({ key: keyFor.event(o.event.id, o.originalStart), type: "event", id: o.event.id, occurrence: o.originalStart.toISOString(), updatedAt, payload: eventPayload(o.title, o.description ?? "", o.startAt, o.endAt, tz) });
  }

  for (const b of blocks) {
    if (b.endAt < from || b.startAt > to) continue;
    const title = (b.kind === "away" ? "✈ Away" : "Not hosting") + (b.note ? ` · ${b.note}` : "");
    add({ key: keyFor.away(b.id), type: "away", id: b.id, occurrence: "", updatedAt: b.updatedAt, payload: eventPayload(title, "", b.startAt, b.endAt, tz) });
  }

  for (const c of choreRows) {
    const cc = comps.filter((x) => x.choreId === c.id);
    for (const day of dueDaysWithin(c, cc, now, tz, WINDOW_FWD_DAYS)) {
      add({
        key: keyFor.chore(c.id, day), type: "chore", id: c.id, occurrence: day, updatedAt: new Date(0),
        payload: allDayPayload(`\u{1F9F9} ${c.title}`, [c.area, c.estimatedMinutes ? `About ${c.estimatedMinutes} min` : null, c.notes].filter(Boolean).join("\n"), day, shiftDayKey(day, 1)),
      });
    }
  }
  return out;
}

function firstNames(s: Parameters<typeof guestNamesOf>[0], userById: Map<number, { name: string }>): string {
  return joinNames(guestNamesOf(s, userById, { firstOnly: true })) || "Guest";
}

const footerPath = (i: DesiredItem) => (i.type === "stay" ? `/stays/${i.id}` : i.type === "event" ? `/events/${i.id}` : "");

/* ------------------------------------------------------------------ context */

interface Ctx {
  conn: ConnectionRow;
  client: CalendarClient;
  tz: string;
  now: Date;
  links: Map<string, LinkRow>; // by itemKey
  byGoogleId: Map<string, LinkRow>;
  desired: Map<string, DesiredItem>;
  changedApp: boolean;
}

async function loadLinks(ctx: Pick<Ctx, "links" | "byGoogleId">) {
  const db = await getDb();
  ctx.links.clear();
  ctx.byGoogleId.clear();
  for (const l of await db.select().from(schema.calendarEventLinks)) {
    ctx.links.set(l.itemKey, l);
    ctx.byGoogleId.set(l.googleEventId, l);
  }
}

async function setLink(ctx: Ctx, itemKey: string, googleEventId: string, hash: string) {
  const db = await getDb();
  const [row] = await db
    .insert(schema.calendarEventLinks)
    .values({ itemKey, googleEventId, hash, syncedAt: ctx.now })
    .onConflictDoUpdate({ target: schema.calendarEventLinks.itemKey, set: { googleEventId, hash, syncedAt: ctx.now } })
    .returning();
  const old = ctx.links.get(itemKey);
  if (old && old.googleEventId !== googleEventId) ctx.byGoogleId.delete(old.googleEventId);
  ctx.links.set(itemKey, row);
  ctx.byGoogleId.set(googleEventId, row);
}

async function dropLink(ctx: Ctx, itemKey: string) {
  const db = await getDb();
  await db.delete(schema.calendarEventLinks).where(eq(schema.calendarEventLinks.itemKey, itemKey));
  const old = ctx.links.get(itemKey);
  if (old) ctx.byGoogleId.delete(old.googleEventId);
  ctx.links.delete(itemKey);
}

function parseItemKey(key: string): { type: ItemType; id: number; occurrence: string } | null {
  const m = /^(stay|away|event|chore):(\d+)(?::(.+))?$/.exec(key);
  return m ? { type: m[1] as ItemType, id: Number(m[2]), occurrence: m[3] ?? "" } : null;
}

const isNotFound = (e: unknown) => isGoogleStatus(e, 404, 410) || /\((404|410)\b/.test(errorMessage(e));

/* ------------------------------------------------------------------ pull (Google -> app) */

export interface PullResult {
  applied: number;
  imported: number;
  conflicts: number;
  failed: number;
  resynced: boolean;
}

async function fetchChanges(ctx: Ctx): Promise<{ items: GEvent[]; nextSyncToken: string | null; resynced: boolean }> {
  let token = ctx.conn.syncToken;
  let resynced = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    const items: GEvent[] = [];
    let pageToken: string | undefined;
    try {
      for (let guard = 0; guard < 50; guard++) {
        const page = await ctx.client.listEvents(ctx.conn.calendarId, { syncToken: token, pageToken });
        items.push(...page.items);
        if (page.nextPageToken) {
          pageToken = page.nextPageToken;
          continue;
        }
        return { items, nextSyncToken: page.nextSyncToken ?? null, resynced };
      }
      throw new Error("Google returned too many pages");
    } catch (e) {
      if (e instanceof GoogleGone && token) {
        await syncLog("pull", "resync", null, "Google invalidated the sync token (410): doing a full resync");
        token = null;
        resynced = true;
        continue;
      }
      throw e;
    }
  }
  throw new Error("Full resync failed");
}

export async function pullChanges(ctx: Ctx): Promise<PullResult> {
  const db = await getDb();
  const res: PullResult = { applied: 0, imported: 0, conflicts: 0, failed: 0, resynced: false };
  const { items, nextSyncToken, resynced } = await fetchChanges(ctx);
  res.resynced = resynced;
  // masters/singles before their exceptions; stable otherwise
  for (const g of items) {
    try {
      const r = await handleGoogleEvent(ctx, g);
      if (r === "applied") res.applied++;
      else if (r === "imported") res.imported++;
      else if (r === "conflict") res.conflicts++;
    } catch (e) {
      res.failed++;
      await syncLog("pull", "error", g.id, errorMessage(e), false, e);
      await reportError({ source: "sync", message: `Google Calendar pull failed for one event: ${errorMessage(e)}`, stack: errorStack(e), route: "gcal pull" }, ctx.now);
    }
  }
  if (res.failed === 0 && nextSyncToken) await db.update(schema.calendarConnections).set({ syncToken: nextSyncToken }).where(eq(schema.calendarConnections.id, ctx.conn.id));
  if (resynced && res.failed === 0 && !nextSyncToken) await db.update(schema.calendarConnections).set({ syncToken: null }).where(eq(schema.calendarConnections.id, ctx.conn.id));
  return res;
}

type Outcome = "applied" | "imported" | "conflict" | "noop";

async function handleGoogleEvent(ctx: Ctx, g: GEvent): Promise<Outcome> {
  const link = ctx.byGoogleId.get(g.id);
  if (g.status === "cancelled") return link ? handleGoogleDelete(ctx, link, g) : "noop";
  if (g.recurringEventId && !identityOf(g)) return "noop"; // an exception of a master we already replaced with app-owned occurrences
  const ident = identityOf(g);
  if (ident) {
    if (!link) {
      // our event, but the link row is missing (crash between insert and link): adopt it if the app still wants it, else remove it
      if (!ctx.desired.has(ident.key)) {
        await ctx.client.deleteEvent(ctx.conn.calendarId, g.id);
        await syncLog("pull", "removed-orphan", ident.key, "Google event has no matching item in the app; removed");
        return "noop";
      }
      const gp0 = fromGoogle(g, ctx.tz);
      await setLink(ctx, ident.key, g.id, gp0 ? hashPayload(gp0) : "");
      return "noop";
    }
    return handleGoogleChange(ctx, link, g);
  }
  return importNew(ctx, g);
}

async function handleGoogleChange(ctx: Ctx, link: LinkRow, g: GEvent): Promise<Outcome> {
  const gp = fromGoogle(g, ctx.tz);
  if (!gp) return "noop";
  const gh = hashPayload(gp);
  if (gh === link.hash) return "noop"; // our own echo, or nothing changed
  const id = parseItemKey(link.itemKey);
  const item = ctx.desired.get(link.itemKey);
  if (!id || !item) {
    await setLink(ctx, link.itemKey, link.googleEventId, gh);
    return "noop";
  }
  if (id.type === "stay") {
    await setLink(ctx, link.itemKey, link.googleEventId, gh); // push will put the app version back
    await syncLog("pull", "stay-repush", link.itemKey, "Stay edited in Google; the app version is restored", true);
    await notifyAdmins({
      kind: "calendar", category: "alerts", title: "Stay changes must be made in the app",
      body: `"${item.payload.title}" was edited in Google Calendar. Stays are controlled by the app, so the calendar was put back. Make the change on the stay itself.`,
      href: `/stays/${id.id}`, dedupeKey: `gcal-stay:${id.id}:${gh}`,
    });
    return "applied";
  }
  if (id.type === "chore") {
    await setLink(ctx, link.itemKey, link.googleEventId, gh);
    return "noop";
  }
  const gUpdated = g.updated ? new Date(g.updated) : ctx.now;
  const appChanged = hashPayload(item.payload) !== link.hash;
  if (appChanged && item.updatedAt.getTime() >= gUpdated.getTime()) {
    await syncLog("pull", "conflict", link.itemKey, `Edited in both places; the app change is newer so it wins (app ${item.updatedAt.toISOString()} vs Google ${gUpdated.toISOString()})`);
    return "conflict";
  }
  if (appChanged) await syncLog("pull", "conflict", link.itemKey, `Edited in both places; the Google change is newer so it wins (Google ${gUpdated.toISOString()} vs app ${item.updatedAt.toISOString()})`);
  const db = await getDb();
  const { start, end } = payloadRange(gp, ctx.tz);
  if (id.type === "away") {
    await db.update(schema.hostAvailability).set({ startAt: start, endAt: end }).where(eq(schema.hostAvailability.id, id.id));
  } else {
    const ev = (await db.select().from(schema.events).where(eq(schema.events.id, id.id)))[0];
    if (!ev) return "noop";
    if (ev.recurrence === "none") {
      await db.update(schema.events).set({ title: gp.title || ev.title, description: gp.description || null, startAt: start, endAt: end }).where(eq(schema.events.id, ev.id));
    } else {
      const originalStart = new Date(id.occurrence);
      await upsertOverride(ev.id, originalStart, { status: "modified", startAt: start, endAt: end, title: gp.title && gp.title !== ev.title ? gp.title : null, description: gp.description && gp.description !== (ev.description ?? "") ? gp.description : null });
    }
    ctx.changedApp = true;
  }
  await setLink(ctx, link.itemKey, link.googleEventId, gh);
  await syncLog("pull", "applied", link.itemKey, `${gp.title} -> ${gp.start}`);
  if (id.type === "away") ctx.changedApp = true;
  return "applied";
}

async function upsertOverride(eventId: number, originalStart: Date, v: { status: "cancelled" | "modified"; startAt?: Date | null; endAt?: Date | null; title?: string | null; description?: string | null }) {
  const db = await getDb();
  const set = { status: v.status, startAt: v.startAt ?? null, endAt: v.endAt ?? null, title: v.title ?? null, description: v.description ?? null, updatedAt: new Date() };
  await db.insert(schema.eventOccurrenceOverrides).values({ eventId, originalStart, ...set }).onConflictDoUpdate({ target: [schema.eventOccurrenceOverrides.eventId, schema.eventOccurrenceOverrides.originalStart], set });
}

async function handleGoogleDelete(ctx: Ctx, link: LinkRow, g: GEvent): Promise<Outcome> {
  const id = parseItemKey(link.itemKey);
  const item = ctx.desired.get(link.itemKey);
  const db = await getDb();
  if (!id || !item) {
    await dropLink(ctx, link.itemKey);
    return "noop";
  }
  const gUpdated = g.updated ? new Date(g.updated) : ctx.now;
  if ((id.type === "event" || id.type === "away") && hashPayload(item.payload) !== link.hash && item.updatedAt.getTime() > gUpdated.getTime()) {
    await dropLink(ctx, link.itemKey); // app edit is newer than the delete: re-create it
    await syncLog("pull", "conflict", link.itemKey, "Deleted in Google but edited later in the app; the app version is kept");
    return "conflict";
  }
  if (id.type === "stay") {
    await dropLink(ctx, link.itemKey); // push re-creates it
    await syncLog("pull", "stay-repush", link.itemKey, "Stay deleted in Google; recreated from the app");
    await notifyAdmins({ kind: "calendar", category: "alerts", title: "Stay changes must be made in the app", body: `"${item.payload.title}" was deleted in Google Calendar, so it was put back. Cancel or change the stay in the app instead.`, href: `/stays/${id.id}`, dedupeKey: `gcal-stay-del:${id.id}:${g.updated ?? ctx.now.toISOString()}` });
    return "applied";
  }
  if (id.type === "chore") {
    const chore = (await db.select().from(schema.chores).where(eq(schema.chores.id, id.id)))[0];
    if (chore && chore.scheduleType === "fixed") {
      const dup = await db.select({ id: schema.choreCompletions.id }).from(schema.choreCompletions).where(and(eq(schema.choreCompletions.choreId, chore.id), eq(schema.choreCompletions.forDate, id.occurrence), eq(schema.choreCompletions.skipped, true)));
      if (!dup.length) await db.insert(schema.choreCompletions).values({ choreId: chore.id, skipped: true, forDate: id.occurrence, note: "Skipped (deleted in Google Calendar)" });
      await syncLog("pull", "chore-skipped", link.itemKey, `Skipped ${chore.title} on ${id.occurrence}`);
    }
    await dropLink(ctx, link.itemKey); // not fixed: the app is authoritative and recreates it
    return "applied";
  }
  if (id.type === "away") {
    await db.delete(schema.hostAvailability).where(eq(schema.hostAvailability.id, id.id));
  } else {
    const ev = (await db.select().from(schema.events).where(eq(schema.events.id, id.id)))[0];
    if (ev) {
      if (ev.recurrence === "none") await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, ev.id));
      else await upsertOverride(ev.id, new Date(id.occurrence), { status: "cancelled" });
    }
  }
  ctx.changedApp = true;
  await dropLink(ctx, link.itemKey);
  await syncLog("pull", "cancelled", link.itemKey, `${item.payload.title} deleted in Google`);
  return "applied";
}

/** An event created directly in the Game Palace calendar. */
async function importNew(ctx: Ctx, g: GEvent): Promise<Outcome> {
  const gp = fromGoogle(g, ctx.tz);
  if (!gp || !gp.title) return "noop";
  const { start } = payloadRange(gp, ctx.tz);
  const kind = classifyImportTitle(gp.title);
  if (g.recurrence?.length) {
    const mapped = kind === "event" ? mapRecurrence(g.recurrence, start, ctx.tz) : null;
    const db = await getDb();
    if (mapped) {
      const { start: s, end: e } = payloadRange(gp, ctx.tz);
      const [ev] = await db.insert(schema.events).values({ title: gp.title, kind: "other", startAt: s, endAt: e, description: gp.description || null, visibility: "admins_only", status: "confirmed", proposedById: ctx.conn.userId, recurrence: mapped.recurrence, recurrenceEndsOn: mapped.recurrenceEndsOn, recurrenceCount: mapped.recurrenceCount }).returning();
      await syncLog("pull", "imported-series", keyFor.event(ev.id, s), `${gp.title} (${mapped.recurrence}) imported as a repeating event`);
    } else {
      const inst = await ctx.client.listInstances(ctx.conn.calendarId, g.id, { timeMin: new Date(ctx.now.getTime() - WINDOW_BACK_DAYS * DAY), timeMax: new Date(ctx.now.getTime() + WINDOW_FWD_DAYS * DAY) });
      let n = 0;
      for (const i of inst) {
        if (i.status === "cancelled") continue;
        if (await importOne(ctx, i, false)) n++;
      }
      await syncLog("pull", "imported-expanded", g.id, `${gp.title}: repeat rule has no match in the app, imported ${n} dated copies`);
    }
    // the app now owns the occurrences and pushes them individually, so the Google series goes
    await ctx.client.deleteEvent(ctx.conn.calendarId, g.id);
    ctx.changedApp = true;
    return "imported";
  }
  return (await importOne(ctx, g, true)) ? "imported" : "noop";
}

async function importOne(ctx: Ctx, g: GEvent, link: boolean): Promise<boolean> {
  const gp = fromGoogle(g, ctx.tz);
  if (!gp || !gp.title) return false;
  const db = await getDb();
  const { start, end } = payloadRange(gp, ctx.tz);
  const kind = classifyImportTitle(gp.title);
  let key: string;
  let ext: { gpType: ItemType; gpId: string; gpOccurrence: string };
  if (kind !== "event") {
    const [row] = await db.insert(schema.hostAvailability).values({ kind: kind === "away" ? "away" : "not_hosting", startAt: start, endAt: end, note: awayNote(gp.title) }).returning();
    key = keyFor.away(row.id);
    ext = { gpType: "away", gpId: String(row.id), gpOccurrence: "" };
  } else {
    const [ev] = await db.insert(schema.events).values({ title: gp.title, kind: "other", startAt: start, endAt: end, description: gp.description || null, visibility: "admins_only", status: "confirmed", proposedById: ctx.conn.userId }).returning();
    key = keyFor.event(ev.id, start);
    ext = { gpType: "event", gpId: String(ev.id), gpOccurrence: start.toISOString() };
  }
  ctx.changedApp = true;
  if (link) {
    await ctx.client.patchEvent(ctx.conn.calendarId, g.id, { extendedProperties: { private: ext } });
    await setLink(ctx, key, g.id, hashPayload(gp));
  }
  await syncLog("pull", "imported", key, `${gp.title} imported from Google${kind === "event" ? " (admins only)" : ""}`);
  return true;
}

/* ------------------------------------------------------------------ push (app -> Google) */

export interface PushResult {
  created: number;
  updated: number;
  deleted: number;
  failed: number;
  remaining: number;
}

export async function pushChanges(ctx: Ctx, maxOps = MAX_OPS): Promise<PushResult> {
  const res: PushResult = { created: 0, updated: 0, deleted: 0, failed: 0, remaining: 0 };
  ctx.desired = await buildDesired(ctx.now, ctx.conn.includeChores);
  await loadLinks(ctx);
  const cal = ctx.conn.calendarId;
  type Op = () => Promise<void>;
  const ops: { key: string; run: Op }[] = [];
  const footer = (i: DesiredItem) => (footerPath(i) ? footerFor(appUrl(), footerPath(i)) : "");
  for (const item of ctx.desired.values()) {
    const link = ctx.links.get(item.key);
    const hash = hashPayload(item.payload);
    if (link && link.hash === hash) continue;
    ops.push({
      key: item.key,
      run: async () => {
        const body = toGoogleBody(item, ctx.tz, footer(item));
        if (link) {
          try {
            const { id: _id, ...patch } = body;
            void _id;
            await ctx.client.patchEvent(cal, link.googleEventId, patch);
            res.updated++;
            await setLink(ctx, item.key, link.googleEventId, hash);
            return;
          } catch (e) {
            if (!isNotFound(e)) throw e;
          }
        }
        await ctx.client.upsertEvent(cal, body);
        res.created++;
        await setLink(ctx, item.key, body.id, hash);
      },
    });
  }
  for (const link of ctx.links.values()) {
    if (ctx.desired.has(link.itemKey)) continue;
    ops.push({
      key: link.itemKey,
      run: async () => {
        await ctx.client.deleteEvent(cal, link.googleEventId);
        await dropLink(ctx, link.itemKey);
        res.deleted++;
      },
    });
  }
  const failures = new Map<string, number>();
  const batch = ops.slice(0, maxOps);
  res.remaining = ops.length - batch.length;
  for (let i = 0; i < batch.length; i += 5) {
    const chunk = batch.slice(i, i + 5);
    const settled = await Promise.allSettled(chunk.map((o) => o.run()));
    for (let j = 0; j < settled.length; j++) {
      const s = settled[j];
      if (s.status === "rejected") {
        res.failed++;
        const gi = googleErrorInfo(s.reason);
        const label = gi.httpStatus ? `${gi.httpStatus}${gi.reason ? ` ${gi.reason}` : ""}` : "other";
        failures.set(label, (failures.get(label) ?? 0) + 1);
        await syncLog("push", "error", chunk[j].key, errorMessage(s.reason), false, s.reason);
        if (s.reason instanceof GoogleAuthError) throw s.reason;
      }
    }
  }
  if (res.created + res.updated + res.deleted > 0) await syncLog("push", "pushed", null, `${res.created} added, ${res.updated} updated, ${res.deleted} removed${res.remaining ? `, ${res.remaining} more waiting` : ""}`);
  if (res.failed > 0) throw new Error(`${res.failed} calendar event${res.failed === 1 ? "" : "s"} could not be pushed to Google (${[...failures].map(([k, n]) => `${k} x${n}`).join(", ")}; see the sync log)`);
  return res;
}

/* ------------------------------------------------------------------ notification channel */

export async function ensureWatch(conn: ConnectionRow, client: CalendarClient, now: Date): Promise<"active" | "renewed" | "skipped"> {
  if (!/^https:\/\//i.test(appUrl())) return "skipped"; // Google only delivers to https
  if (conn.channelId && conn.channelExpiresAt && conn.channelExpiresAt.getTime() > now.getTime() + 2 * DAY) return "active";
  const db = await getDb();
  const id = randomUUID();
  const token = randomBytes(24).toString("hex");
  try {
    const w = await client.watch(conn.calendarId, { id, token, address: webhookAddress() });
    await db.update(schema.calendarConnections).set({ channelId: id, channelToken: token, channelResourceId: w.resourceId, channelExpiresAt: w.expiration }).where(eq(schema.calendarConnections.id, conn.id));
    if (conn.channelId && conn.channelResourceId) await client.stopChannel(conn.channelId, conn.channelResourceId).catch(() => undefined);
    await syncLog("system", "watch", null, `Push notifications ${conn.channelId ? "renewed" : "started"} until ${w.expiration.toISOString()}`);
    Object.assign(conn, { channelId: id, channelToken: token, channelResourceId: w.resourceId, channelExpiresAt: w.expiration });
    return "renewed";
  } catch (e) {
    await syncLog("system", "watch", null, `Could not start push notifications: ${errorMessage(e)}`, false);
    return "skipped";
  }
}

/* ------------------------------------------------------------------ the sync cycle */

export interface SyncResult {
  ok: boolean;
  skipped?: "not_connected" | "busy" | "needs_reconnect";
  error?: string;
  pull?: PullResult;
  push?: PushResult;
}

async function acquire(connId: number, now: Date): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(schema.calendarConnections)
    .set({ syncingSince: now })
    .where(and(eq(schema.calendarConnections.id, connId), or(isNull(schema.calendarConnections.syncingSince), lt(schema.calendarConnections.syncingSince, new Date(now.getTime() - LOCK_MS)))))
    .returning({ id: schema.calendarConnections.id });
  return rows.length > 0;
}

/** Pull Google changes, then push app changes. Never throws: failures are recorded, reported through error alerts, and retried. */
export async function runSync(opts: { now?: Date; reason?: string; maxOps?: number } = {}): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const conn = await getConnection();
  if (!conn) return { ok: true, skipped: "not_connected" };
  if (conn.needsReconnect) return { ok: false, skipped: "needs_reconnect", error: "Google Calendar needs to be reconnected" };
  if (!(await acquire(conn.id, now))) return { ok: true, skipped: "busy" };
  const db = await getDb();
  const startedPending = await db.select({ id: schema.calendarOutbox.id }).from(schema.calendarOutbox).where(eq(schema.calendarOutbox.status, "pending"));
  try {
    const tz = (await ensureSettings()).timezone;
    const client = getCalendarClient(decryptToken(conn.refreshTokenEnc));
    await ensureWatch(conn, client, now);
    const ctx: Ctx = { conn, client, tz, now, links: new Map(), byGoogleId: new Map(), desired: await buildDesired(now, conn.includeChores), changedApp: false };
    await loadLinks(ctx);
    const pull = await pullChanges(ctx);
    if (ctx.changedApp) {
      const { syncCleaning } = await import("./sync");
      await syncCleaning(now).catch(() => undefined);
    }
    const push = await pushChanges(ctx, opts.maxOps);
    if (pull.failed > 0) throw new Error(`${pull.failed} change${pull.failed === 1 ? "" : "s"} from Google could not be applied (see the sync log)`);
    if (startedPending.length && push.remaining === 0) await db.update(schema.calendarOutbox).set({ status: "done", processedAt: now }).where(inArray(schema.calendarOutbox.id, startedPending.map((r) => r.id)));
    await db.update(schema.calendarConnections).set({ lastSyncAt: now, lastSyncOk: true, lastError: null, syncingSince: null }).where(eq(schema.calendarConnections.id, conn.id));
    await pruneLog();
    return { ok: true, pull, push };
  } catch (e) {
    const msg = errorMessage(e);
    const reconnect = e instanceof GoogleAuthError;
    await db.update(schema.calendarConnections).set({ lastSyncAt: now, lastSyncOk: false, lastError: msg.slice(0, 500), syncingSince: null, ...(reconnect ? { needsReconnect: true } : {}) }).where(eq(schema.calendarConnections.id, conn.id));
    if (startedPending.length) {
      await db.update(schema.calendarOutbox).set({ attempts: sql`${schema.calendarOutbox.attempts} + 1`, lastError: msg.slice(0, 300) }).where(inArray(schema.calendarOutbox.id, startedPending.map((r) => r.id)));
    }
    await syncLog("system", "sync-failed", null, msg, false);
    await reportError({ source: "sync", message: `Google Calendar sync failed: ${msg}`, stack: errorStack(e), route: "gcal sync" }, now);
    return { ok: false, error: msg };
  }
}

/* ------------------------------------------------------------------ triggers */

/** Queue a reconcile (one pending row at most) and process it right after the current request. */
export async function enqueueCalendarSync(reason: string): Promise<boolean> {
  const db = await getDb();
  if (!(await getConnection())) return false;
  const pending = await db.select({ id: schema.calendarOutbox.id }).from(schema.calendarOutbox).where(eq(schema.calendarOutbox.status, "pending")).limit(1);
  if (!pending.length) await db.insert(schema.calendarOutbox).values({ reason });
  return true;
}

function inBackground(fn: () => Promise<unknown>) {
  const safe = () => fn().catch(() => undefined);
  try {
    after(safe);
  } catch {
    void safe(); // outside a request (scripts, tests)
  }
}

export async function processOutbox(now: Date = new Date()): Promise<SyncResult | null> {
  const db = await getDb();
  const pending = await db.select({ id: schema.calendarOutbox.id }).from(schema.calendarOutbox).where(eq(schema.calendarOutbox.status, "pending")).limit(1);
  if (!pending.length) return null;
  return runSync({ now, reason: "outbox" });
}

/** Called by every app action that changes calendar-visible data. Best effort, never blocks or throws. */
export async function calendarTouched(reason: string): Promise<void> {
  try {
    if (await enqueueCalendarSync(reason)) inBackground(() => processOutbox());
  } catch {
    /* never block the action */
  }
}

/** Dashboard/calendar loads: if the last sync is older than 5 minutes, sync in the background. */
export async function maybeSyncInBackground(now: Date = new Date()): Promise<boolean> {
  try {
    const conn = await getConnection();
    if (!conn || conn.needsReconnect) return false;
    if (conn.lastSyncAt && now.getTime() - conn.lastSyncAt.getTime() < THROTTLE_MS) return false;
    inBackground(() => runSync({ now, reason: "page" }));
    return true;
  } catch {
    return false;
  }
}

/** Validate a Google push notification; returns whether a sync should run. */
export async function checkWebhook(h: { channelId: string | null; token: string | null; state: string | null }): Promise<"bad" | "ignored" | "sync"> {
  const conn = await getConnection();
  if (!conn?.channelId || !conn.channelToken || !h.channelId || !h.token) return "bad";
  if (!safeEqual(h.channelId, conn.channelId) || !safeEqual(h.token, conn.channelToken)) return "bad";
  return h.state === "sync" ? "ignored" : "sync";
}

export function syncInBackground(reason: string) {
  inBackground(() => runSync({ reason }));
}

/** The daily job: retry the outbox, reconcile both ways, renew the notification channel. */
export async function dailyCalendarJob(now: Date): Promise<{ ok: boolean; error?: string } | null> {
  const conn = await getConnection();
  if (!conn) return null;
  const r = await runSync({ now, reason: "daily", maxOps: 200 });
  if (r.skipped === "busy") return null;
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/* ------------------------------------------------------------------ connect / disconnect */

export async function saveConnection(input: { userId: number; googleEmail: string | null; refreshToken: string; scope: string | null }, client: CalendarClient, tz: string): Promise<ConnectionRow> {
  const db = await getDb();
  const existing = await getConnection();
  if (existing) await disconnectCalendar().catch(() => undefined);
  const cal = await client.createCalendar("Game Palace", tz);
  const [row] = await db
    .insert(schema.calendarConnections)
    .values({ userId: input.userId, googleEmail: input.googleEmail, refreshTokenEnc: encryptToken(input.refreshToken), scope: input.scope, calendarId: cal.id })
    .returning();
  await syncLog("system", "connected", null, `Connected ${input.googleEmail ?? "a Google account"}; created the "Game Palace" calendar`);
  await db.insert(schema.calendarOutbox).values({ reason: "connected" });
  return row;
}

export async function disconnectCalendar(): Promise<void> {
  const conn = await getConnection();
  if (!conn) return;
  const db = await getDb();
  try {
    const client = getCalendarClient(decryptToken(conn.refreshTokenEnc));
    if (conn.channelId && conn.channelResourceId) await client.stopChannel(conn.channelId, conn.channelResourceId).catch(() => undefined);
    await client.revoke().catch(() => undefined);
  } catch {
    /* if the key changed we can still delete our copy */
  }
  await db.delete(schema.calendarEventLinks);
  await db.delete(schema.calendarOutbox);
  await db.delete(schema.calendarConnections).where(eq(schema.calendarConnections.id, conn.id));
  await syncLog("system", "disconnected", null, "Disconnected: access revoked and the saved sign-in deleted");
}

export { dayKey };
