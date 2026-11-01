"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { checkbox, parseForm, requireAdmin, type ActionState } from "@/lib/forms";
import { getCalendarClient } from "@/lib/gcal-client";
import { decryptToken, disconnectCalendar, enqueueCalendarSync, getConnection, runSync, syncLog } from "@/lib/gcal-sync";

const refresh = () => revalidatePath("/settings/calendar");

export async function syncCalendarNow(): Promise<ActionState> {
  await requireAdmin();
  const r = await runSync({ reason: "manual", maxOps: 250 });
  refresh();
  if (r.skipped === "not_connected") return { error: "Google Calendar isn't connected." };
  if (r.skipped === "busy") return { ok: true, message: "A sync is already running. Check back in a moment." };
  if (!r.ok) return { error: r.error ?? "Sync failed." };
  const p = r.pull;
  const q = r.push;
  const bits = [q && q.created + q.updated + q.deleted > 0 ? `sent ${q.created + q.updated + q.deleted} change${q.created + q.updated + q.deleted === 1 ? "" : "s"} to Google` : null, p && p.applied + p.imported > 0 ? `brought in ${p.applied + p.imported} from Google` : null, q?.remaining ? `${q.remaining} more waiting (press again)` : null].filter(Boolean);
  return { ok: true, message: bits.length ? `Synced: ${bits.join(", ")}.` : "Synced. Everything was already up to date." };
}

export async function disconnectGoogleCalendar(): Promise<ActionState> {
  await requireAdmin();
  await disconnectCalendar();
  refresh();
  return { ok: true, message: "Disconnected. Google access was revoked and the saved sign-in was deleted. The Game Palace calendar still exists in Google; delete it there if you no longer want it." };
}

export async function shareGoogleCalendar(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ email: z.string().trim().toLowerCase().email("Pick an admin to share with.") }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const target = (await db.select().from(schema.users).where(and(eq(schema.users.role, "admin"), eq(schema.users.disabled, false)))).find((u) => u.email?.toLowerCase() === parsed.data.email);
  if (!target) return { error: "You can only share the calendar with an admin of this app." };
  const conn = await getConnection();
  if (!conn) return { error: "Google Calendar isn't connected." };
  if (conn.sharedWith.includes(parsed.data.email)) return { ok: true, message: "Already shared." };
  try {
    await getCalendarClient(decryptToken(conn.refreshTokenEnc)).shareCalendar(conn.calendarId, parsed.data.email);
  } catch (e) {
    await syncLog("system", "share-failed", null, e instanceof Error ? e.message : "share failed", false);
    return { error: `Google wouldn't let the app share it (${e instanceof Error ? e.message.slice(0, 160) : "unknown error"}). In Google Calendar, open the "Game Palace" calendar's settings and add ${parsed.data.email} under "Share with specific people", with "Make changes to events".` };
  }
  await db.update(schema.calendarConnections).set({ sharedWith: [...conn.sharedWith, parsed.data.email] }).where(eq(schema.calendarConnections.id, conn.id));
  await syncLog("system", "shared", null, `Shared the calendar with ${parsed.data.email} (can make changes)`);
  refresh();
  return { ok: true, message: `Shared with ${parsed.data.email}. They get an email from Google to accept.` };
}

export async function setCalendarChores(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ includeChores: checkbox }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const conn = await getConnection();
  if (!conn) return { error: "Google Calendar isn't connected." };
  const db = await getDb();
  await db.update(schema.calendarConnections).set({ includeChores: parsed.data.includeChores }).where(eq(schema.calendarConnections.id, conn.id));
  await enqueueCalendarSync("chores-toggle");
  const r = await runSync({ reason: "chores-toggle" });
  refresh();
  return r.ok ? { ok: true, message: parsed.data.includeChores ? "Chores will show on the Google calendar." : "Chores removed from the Google calendar." } : { error: r.error ?? "Saved, but the sync failed." };
}
