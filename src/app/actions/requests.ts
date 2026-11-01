"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { isSpaceId, loadHouse } from "@/lib/data";
import { checkbox, idField, optStr, parseForm, requireAdmin, type ActionState } from "@/lib/forms";
import { changeWarnings, stayWarnings } from "@/lib/inbox";
import { notifyUser } from "@/lib/notify";
import { applyChange } from "@/lib/requests";
import { hasBlock } from "@/lib/rules";
import { syncCleaning } from "@/lib/sync";
import { calendarTouched } from "@/lib/gcal-sync";
import { warningsForRequest } from "@/lib/gamewarn";
import { getCurrentUser } from "@/lib/authz";

const refresh = () => revalidatePath("/", "layout");

type Result = { error?: string; ok?: true; message?: string };

/** Reuse an external room with the same label, or create one from what the guest told us. */
async function ensureExternalRoom(label: string, address: string | null): Promise<number> {
  const db = await getDb();
  const all = await db.select().from(schema.rooms).where(eq(schema.rooms.kind, "external"));
  const hit = all.find((r) => (r.locationLabel ?? r.name).trim().toLowerCase() === label.trim().toLowerCase());
  if (hit) {
    if (!hit.address && address) await db.update(schema.rooms).set({ address }).where(eq(schema.rooms.id, hit.id));
    return hit.id;
  }
  const [row] = await db
    .insert(schema.rooms)
    .values({ name: label, kind: "external", locationLabel: label, address, sleeps: null, detailsVisibility: "staying_guests", dogFriendly: false })
    .returning({ id: schema.rooms.id });
  return row.id;
}

async function addAdminComment(subjectType: "stay" | "change" | "game" | "event", subjectId: number, body: string | null) {
  if (!body) return;
  const me = await getCurrentUser();
  if (!me) return;
  const db = await getDb();
  await db.insert(schema.requestComments).values({ subjectType, subjectId, authorId: me.id, body: body.slice(0, 1000) });
}

async function approveStayCore(id: number, o: { roomId: number | null; override: boolean; message: string | null; decline?: boolean }): Promise<Result> {
  const house = await loadHouse();
  const stay = house.stays.find((s) => s.id === id);
  if (!stay || stay.status !== "requested") return { error: "That request is no longer pending." };
  const db = await getDb();
  const guests = [stay.guestId, ...(stay.partnerGuestId ? [stay.partnerGuestId] : [])];
  if (o.decline) {
    await db.update(schema.stays).set({ status: "declined", decidedAt: new Date(), updatedAt: new Date() }).where(eq(schema.stays.id, id));
    await addAdminComment("stay", id, o.message);
    for (const g of guests) await notifyUser(g, { kind: "decision", category: "decisions", title: "Your stay request was declined", body: o.message, href: `/my-stays/${id}`, dedupeKey: `decision:stay:${id}:declined:${Date.now()}` });
    await syncCleaning();
    await calendarTouched("requests");
    refresh();
    return { ok: true, message: "Declined." };
  }
  let roomId = o.roomId ?? stay.roomId ?? null;
  if (!roomId && stay.staysElsewhere && stay.elsewhereLabel) roomId = await ensureExternalRoom(stay.elsewhereLabel, stay.elsewhereAddress);
  if (!roomId && stay.preferredRoomId) roomId = stay.preferredRoomId;
  if (!roomId) return { error: "Choose a room first (a house room, or an external place)." };
  if (await isSpaceId(roomId)) return { error: "That is a space, not a bookable room." };
  const house2 = roomId && !house.roomById.has(roomId) ? await loadHouse() : house;
  const warnings = stayWarnings(house2, stay, roomId);
  if (hasBlock(warnings)) return { error: "Cannot approve: " + warnings.filter((w) => w.severity === "block").map((w) => w.message).join(" ") };
  if (warnings.length > 0 && !o.override) return { error: "Review the warnings and tick “Approve anyway” to continue." };
  await db.update(schema.stays).set({ roomId, status: "approved", decidedAt: new Date(), updatedAt: new Date() }).where(eq(schema.stays.id, id));
  await addAdminComment("stay", id, o.message);
  for (const g of guests) await notifyUser(g, { kind: "decision", category: "decisions", title: "Your stay was approved", body: o.message ?? "See the details and the house guide.", href: `/my-stays/${id}`, dedupeKey: `decision:stay:${id}:approved` });
  await syncCleaning();
  await calendarTouched("requests");
  refresh();
  return { ok: true, message: "Approved." };
}

const stayDecision = z.object({ id: idField.refine((v) => v != null), decision: z.enum(["approved", "declined"]), roomId: idField, override: checkbox, message: optStr });

export async function decideStayRequest(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(stayDecision, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  return approveStayCore(d.id as number, { roomId: d.roomId, override: d.override, message: d.message ?? null, decline: d.decision === "declined" });
}

async function decideChangeCore(id: number, o: { approve: boolean; override: boolean; message: string | null }): Promise<Result> {
  const db = await getDb();
  const change = (await db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.id, id)))[0];
  if (!change || change.status !== "pending") return { error: "That change is no longer pending." };
  const house = await loadHouse();
  const stay = house.stays.find((s) => s.id === change.stayId);
  if (!stay) return { error: "Stay not found." };
  const guests = [stay.guestId, ...(stay.partnerGuestId ? [stay.partnerGuestId] : [])];
  if (!o.approve) {
    await db.update(schema.stayChangeRequests).set({ status: "declined", decidedAt: new Date() }).where(eq(schema.stayChangeRequests.id, id));
    await addAdminComment("change", id, o.message);
    for (const g of guests) await notifyUser(g, { kind: "decision", category: "decisions", title: "Your change request was declined", body: o.message, href: `/my-stays/${stay.id}`, dedupeKey: `decision:change:${id}` });
    refresh();
    return { ok: true, message: "Declined." };
  }
  const warnings = changeWarnings(house, stay, change);
  if (hasBlock(warnings)) return { error: "Cannot approve: " + warnings.filter((w) => w.severity === "block").map((w) => w.message).join(" ") };
  if (warnings.length > 0 && !o.override) return { error: "Review the warnings and tick “Approve anyway” to continue." };
  await db.update(schema.stays).set({ ...applyChange(change), updatedAt: new Date() }).where(eq(schema.stays.id, stay.id));
  await db.update(schema.stayChangeRequests).set({ status: "approved", decidedAt: new Date() }).where(eq(schema.stayChangeRequests.id, id));
  await addAdminComment("change", id, o.message);
  for (const g of guests) await notifyUser(g, { kind: "decision", category: "decisions", title: change.proposedCancel ? "Your stay was cancelled as requested" : "Your change was approved", body: o.message, href: `/my-stays/${stay.id}`, dedupeKey: `decision:change:${id}` });
  await syncCleaning();
  await calendarTouched("requests");
  refresh();
  return { ok: true, message: "Approved." };
}

const changeDecision = z.object({ id: idField.refine((v) => v != null), decision: z.enum(["approved", "declined"]), override: checkbox, message: optStr });

export async function decideChangeRequest(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(changeDecision, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  return decideChangeCore(d.id as number, { approve: d.decision === "approved", override: d.override, message: d.message ?? null });
}

async function decideGameCore(id: number, o: { approve: boolean; override: boolean; message: string | null }): Promise<Result> {
  const db = await getDb();
  const req = (await db.select().from(schema.gameRequests).where(eq(schema.gameRequests.id, id)))[0];
  if (!req || req.status !== "pending") return { error: "That request is no longer pending." };
  if (o.approve) {
    const w = await warningsForRequest(id);
    if (w.length > 0 && !o.override) return { error: "Review the warnings and tick “Approve anyway” to continue." };
  }
  await db.update(schema.gameRequests).set({ status: o.approve ? "approved" : "declined", decisionNote: o.message }).where(eq(schema.gameRequests.id, id));
  const [game] = await db.select().from(schema.games).where(eq(schema.games.id, req.gameId));
  await notifyUser(req.requestedById, { kind: "decision", category: "decisions", title: `${game?.name ?? "Game"} request ${o.approve ? "approved" : "declined"}`, body: o.message, href: "/shelf", dedupeKey: `decision:game:${id}` });
  refresh();
  return { ok: true, message: o.approve ? "Approved." : "Declined." };
}

export async function decideGameRequestInbox(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), decision: z.enum(["approved", "declined"]), override: checkbox, message: optStr }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  return decideGameCore(d.id as number, { approve: d.decision === "approved", override: d.override, message: d.message ?? null });
}

async function decideEventCore(id: number, o: { approve: boolean; message: string | null }): Promise<Result> {
  const db = await getDb();
  const ev = (await db.select().from(schema.events).where(eq(schema.events.id, id)))[0];
  if (!ev || ev.status !== "proposed") return { error: "That proposal is no longer pending." };
  await db.update(schema.events).set({ status: o.approve ? "confirmed" : "cancelled" }).where(eq(schema.events.id, id));
  await addAdminComment("event", id, o.message);
  if (ev.proposedById) await notifyUser(ev.proposedById, { kind: "decision", category: "decisions", title: `Your event “${ev.title}” was ${o.approve ? "confirmed" : "declined"}`, body: o.message, href: "/welcome/events", dedupeKey: `decision:event:${id}` });
  refresh();
  return { ok: true, message: o.approve ? "Confirmed." : "Declined." };
}

export async function decideEventProposal(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), decision: z.enum(["confirmed", "declined"]), message: optStr }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  return decideEventCore(d.id as number, { approve: d.decision === "confirmed", message: d.message ?? null });
}

/** Approves only what has no warnings at all. Anything needing judgement stays in the queue. */
export async function bulkApprove(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const keys = fd.getAll("keys").map(String).filter((k) => /^(stay|change|game|event):\d+$/.test(k));
  if (keys.length === 0) return { error: "Tick at least one request." };
  let done = 0;
  const skipped: string[] = [];
  for (const k of keys) {
    const [type, idStr] = k.split(":");
    const id = Number(idStr);
    let r: Result;
    if (type === "stay") {
      const house = await loadHouse();
      const stay = house.stays.find((s) => s.id === id);
      const roomId = stay ? (stay.roomId ?? stay.preferredRoomId ?? null) : null;
      r = !stay || !roomId ? { error: "needs a room" } : await approveStayCore(id, { roomId, override: false, message: null });
    } else if (type === "change") r = await decideChangeCore(id, { approve: true, override: false, message: null });
    else if (type === "game") r = await decideGameCore(id, { approve: true, override: false, message: null });
    else r = await decideEventCore(id, { approve: true, message: null });
    if (r.ok) done++;
    else skipped.push(k);
  }
  refresh();
  return { ok: true, message: `Approved ${done}. ${skipped.length ? `${skipped.length} need a closer look (warnings or no room yet).` : ""}`.trim() };
}

export async function createExternalRoomForStay(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const stay = (await db.select().from(schema.stays).where(and(eq(schema.stays.id, parsed.data.id as number))))[0];
  if (!stay || !stay.staysElsewhere || !stay.elsewhereLabel) return { error: "This guest didn't say they're staying elsewhere." };
  const roomId = await ensureExternalRoom(stay.elsewhereLabel, stay.elsewhereAddress);
  await db.update(schema.stays).set({ roomId, updatedAt: new Date() }).where(eq(schema.stays.id, stay.id));
  refresh();
  return { ok: true, message: "External room created and assigned." };
}
