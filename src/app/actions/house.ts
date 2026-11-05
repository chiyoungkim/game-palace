"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ensureSettings, newToken } from "@/lib/data";
import { checkbox, idField, localDateTime, optStr, parseForm, reqInt, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { getCurrentUser } from "@/lib/authz";
import { cleaningPoints } from "@/lib/gpp";
import { autoCompleteTask, reopenAutoTask } from "@/lib/chore-auto";
import { TICK_AS_COOKIE, earn, isOptedIn, resolveCredit, reverseSource } from "@/lib/gpp-data";
import { cookies } from "next/headers";
import { syncCleaning } from "@/lib/sync";
import { calendarTouched } from "@/lib/gcal-sync";
import { isSignupMode, newJoinCode } from "@/lib/signup";
import { parseLocalInput } from "@/lib/time";

const refresh = () => revalidatePath("/", "layout");

/* ---------- settings ---------- */
const settingsForm = z.object({
  houseName: reqStr("House name"),
  timezone: reqStr("Timezone").refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown timezone (use an IANA name like America/New_York)"),
  maxOccupancy: reqInt("Max occupancy", 1),
  maxDogs: reqInt("Max dogs", 0),
  turnoverBufferHours: reqInt("Turnover buffer", 0),
  emptyRoomResetDays: reqInt("Empty-room reset days", 1),
  guestsCanChooseRoom: checkbox,
  maxRequestNights: reqInt("Max request length", 1),
  maxRequestAheadDays: reqInt("Request horizon", 1),
  adminEmailRequests: checkbox,
  adminEmailComments: checkbox,
  adminEmailDigest: checkbox,
  autoCompleteChores: checkbox,
});

export async function saveSettings(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(settingsForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const s = await ensureSettings();
  const db = await getDb();
  await db.update(schema.settings).set(parsed.data).where(eq(schema.settings.id, s.id));
  await syncCleaning();
  refresh();
  return { ok: true, message: "Settings saved." };
}

export async function regenerateIcsToken() {
  await requireAdmin();
  const s = await ensureSettings();
  const db = await getDb();
  await db.update(schema.settings).set({ icsToken: newToken() }).where(eq(schema.settings.id, s.id));
  refresh();
}

export async function saveSignupMode(fd: FormData): Promise<void> {
  await requireAdmin();
  const mode = String(fd.get("signupMode") ?? "");
  if (!isSignupMode(mode)) return;
  const s = await ensureSettings();
  const db = await getDb();
  await db.update(schema.settings).set({ signupMode: mode, ...(mode === "join_link" && !s.joinCode ? { joinCode: newJoinCode() } : {}) }).where(eq(schema.settings.id, s.id));
  refresh();
}

export async function regenerateJoinCode(): Promise<void> {
  await requireAdmin();
  const s = await ensureSettings();
  const db = await getDb();
  await db.update(schema.settings).set({ joinCode: newJoinCode() }).where(eq(schema.settings.id, s.id));
  refresh();
}

/* ---------- availability ---------- */
const availForm = z.object({
  kind: z.enum(["away", "not_hosting"]),
  startAt: localDateTime("Start"),
  endAt: localDateTime("End"),
  note: optStr,
});

export async function addAvailability(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(availForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const { timezone } = await ensureSettings();
  const startAt = parseLocalInput(parsed.data.startAt, timezone);
  const endAt = parseLocalInput(parsed.data.endAt, timezone);
  if (endAt <= startAt) return { error: "End must be after start." };
  const db = await getDb();
  await db.insert(schema.hostAvailability).values({ kind: parsed.data.kind, startAt, endAt, note: parsed.data.note });
  await calendarTouched("availability");
  refresh();
  return { ok: true, message: "Block added." };
}

export async function deleteAvailability(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.hostAvailability).where(eq(schema.hostAvailability.id, parsed.data.id as number));
  await calendarTouched("availability");
  refresh();
}

/* ---------- supplies & linen ---------- */
const supplyForm = z.object({
  id: idField,
  name: reqStr("Name"),
  category: z.enum(["linens", "toiletries", "cleaning", "kitchen", "other"]),
  quantity: reqInt("Quantity", 0),
  unit: optStr,
  lowThreshold: reqInt("Low threshold", 0),
  location: optStr,
  notes: optStr,
});

export async function saveSupply(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(supplyForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const { id, ...values } = parsed.data;
  const db = await getDb();
  if (id) await db.update(schema.supplyItems).set(values).where(eq(schema.supplyItems.id, id));
  else await db.insert(schema.supplyItems).values(values);
  await syncCleaning();
  refresh();
  return { ok: true, message: "Saved." };
}

export async function adjustSupply(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), delta: reqInt("Delta", -1000) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const row = (await db.select().from(schema.supplyItems).where(eq(schema.supplyItems.id, parsed.data.id as number)))[0];
  if (!row) return;
  await db.update(schema.supplyItems).set({ quantity: Math.max(0, row.quantity + parsed.data.delta) }).where(eq(schema.supplyItems.id, row.id));
  await syncCleaning();
  refresh();
}

export async function deleteSupply(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.supplyItems).where(eq(schema.supplyItems.id, parsed.data.id as number));
  await syncCleaning();
  refresh();
}

const linenForm = z.object({ id: idField, name: reqStr("Name"), fitsRoomId: idField, notes: optStr, status: z.enum(["clean", "in_use", "dirty"]).default("clean") });

export async function saveLinen(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(linenForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const { id, ...values } = parsed.data;
  const db = await getDb();
  if (id) await db.update(schema.linenSets).set(values).where(eq(schema.linenSets.id, id));
  else await db.insert(schema.linenSets).values(values);
  refresh();
  return { ok: true, message: "Saved." };
}

export async function setLinenStatus(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), status: z.enum(["clean", "in_use", "dirty"]) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.update(schema.linenSets).set({ status: parsed.data.status }).where(eq(schema.linenSets.id, parsed.data.id as number));
  refresh();
}

export async function deleteLinen(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.linenSets).where(eq(schema.linenSets.id, parsed.data.id as number));
  refresh();
}

/* ---------- cleaning ---------- */
export async function toggleChecklist(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), index: reqInt("Index", 0) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const t = (await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, parsed.data.id as number)))[0];
  if (!t) return;
  const me = await getCurrentUser();
  const done = new Set(t.checklistDone);
  const unticking = done.has(parsed.data.index);
  if (unticking) done.delete(parsed.data.index);
  else done.add(parsed.data.index);
  const next = { ...t, checklistDone: [...done].sort((a, b) => a - b) };
  await db.update(schema.cleaningTasks).set({ checklistDone: next.checklistDone }).where(eq(schema.cleaningTasks.id, t.id));
  if (unticking) await reopenAutoTask(next, me?.id ?? null);
  else await autoCompleteTask(next, { creditedUserId: resolveCredit(null, (await cookies()).get(TICK_AS_COOKIE)?.value, me?.id ?? null), createdById: me?.id ?? null });
  refresh();
}

export async function setTaskStatus(fd: FormData) {
  await requireAdmin();
  const me = await getCurrentUser();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), status: z.enum(["todo", "done", "skipped"]), credit: optStr }), fd);
  if (!parsed.ok) return;
  const id = parsed.data.id as number;
  const db = await getDb();
  const before = (await db.select().from(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, id)))[0];
  if (!before) return;
  const status = parsed.data.status;
  const creditTo = resolveCredit(parsed.data.credit, (await cookies()).get(TICK_AS_COOKIE)?.value, me?.id ?? null);
  const creditedUserId = status === "done" && before.status !== "done" && (await isOptedIn(creditTo)) ? creditTo : null;
  const points = status === "done" && before.status !== "done" ? cleaningPoints(await ensureSettings(), before.kind) : null;
  if (before.status === "done" && status !== "done") await reverseSource("cleaning_task", id, me?.id ?? null, "Task reopened");
  await db
    .update(schema.cleaningTasks)
    .set({ status, doneAt: status === "todo" ? null : new Date(), ...(status === "done" && before.status !== "done" ? { creditedUserId, pointsAwarded: points } : {}), ...(status !== "done" ? { creditedUserId: null, pointsAwarded: null, autoCompleted: false } : {}) })
    .where(eq(schema.cleaningTasks.id, id));
  if (points && creditedUserId) await earn({ userId: creditedUserId, points, sourceType: "cleaning_task", sourceId: id, createdById: me?.id ?? null });
  refresh();
}

export async function deleteTask(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.cleaningTasks).where(eq(schema.cleaningTasks.id, parsed.data.id as number));
  refresh();
}

const taskForm = z.object({
  title: reqStr("Title"),
  roomId: idField,
  dueAt: localDateTime("Due"),
  urgent: checkbox,
  notes: optStr,
  checklist: optStr,
});

export async function addTask(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(taskForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const { timezone } = await ensureSettings();
  const db = await getDb();
  await db.insert(schema.cleaningTasks).values({
    kind: "custom",
    title: parsed.data.title,
    roomId: parsed.data.roomId,
    dueAt: parseLocalInput(parsed.data.dueAt, timezone),
    urgent: parsed.data.urgent,
    notes: parsed.data.notes,
    autoGenerated: false,
    checklist: (parsed.data.checklist ?? "").split("\n").map((l) => l.trim()).filter(Boolean),
  });
  refresh();
  return { ok: true, message: "Task added." };
}

export async function runCleaningSync() {
  await requireAdmin();
  await syncCleaning();
  refresh();
}

