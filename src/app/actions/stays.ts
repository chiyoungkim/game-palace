"use server";

import { eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { isSpaceId, loadHouse, ruleContext, toStayLike } from "@/lib/data";
import { checkbox, idField, localDateTime, optStr, parseForm, requireAdmin, reqInt, type ActionState } from "@/lib/forms";
import { checkStay, hasBlock } from "@/lib/rules";
import { guestRows, normalizeGuests, writeStayGuests } from "@/lib/stay-guests";
import { syncCleaning } from "@/lib/sync";
import { calendarTouched } from "@/lib/gcal-sync";
import { parseLocalInput } from "@/lib/time";

const stayForm = z.object({
  id: idField,
  guestId: idField.refine((v) => v != null, "Pick a guest"),
  roomId: idField,
  arriveAt: localDateTime("Arrival"),
  departAt: localDateTime("Departure"),
  visibility: z.enum(["public", "private"]),
  bringingDog: checkbox,
  dogCount: reqInt("Dog count", 0).default(0),
  eventId: z.string().optional().transform((v) => v ?? ""),
  pickupNeeded: checkbox,
  pickupDetails: optStr,
  earlyCheckin: checkbox,
  lateCheckout: checkbox,
  dietaryNotes: optStr,
  plusOneNotes: optStr,
  guestNotes: optStr,
  hostNotes: optStr,
});

function refresh() {
  revalidatePath("/", "layout");
}

/** "12" for a one-off event, "12@2026-11-06T00:00:00.000Z" for one occurrence of a series. */
function parseLinkedEvent(v: string): { eventId: number | null; occurrenceStart: Date | null } {
  const [idPart, startPart] = v.split("@");
  const eventId = Number(idPart);
  if (!Number.isInteger(eventId) || eventId <= 0) return { eventId: null, occurrenceStart: null };
  const occ = startPart ? new Date(startPart) : null;
  return { eventId, occurrenceStart: occ && !Number.isNaN(occ.getTime()) ? occ : null };
}

export async function saveStay(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(stayForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const arriveAt = parseLocalInput(d.arriveAt, tz);
  const departAt = parseLocalInput(d.departAt, tz);
  if (departAt <= arriveAt) return { error: "Departure must be after arrival." };
  // everyone on the stay: members (guestUserId, repeated) and people who are not in the system (guestName, repeated)
  const people = normalizeGuests([
    { userId: d.guestId as number },
    ...fd.getAll("guestUserId").map((v) => ({ userId: Number(v) })),
    ...fd.getAll("guestName").map((v) => ({ name: String(v) })),
  ]);
  const memberIds = people.filter((p): p is { userId: number } => "userId" in p).map((p) => p.userId);
  const known = new Set(house.users.map((u) => u.id));
  if (memberIds.some((id) => !known.has(id))) return { error: "One of the people on this stay no longer exists." };

  if (await isSpaceId(d.roomId)) return { error: "That is a space, not a bookable room." };
  const linkedEvent = parseLinkedEvent(d.eventId);
  const values = {
    guestId: d.guestId as number,
    roomId: d.roomId,
    arriveAt,
    departAt,
    visibility: d.visibility,
    bringingDog: d.bringingDog,
    dogCount: d.bringingDog ? Math.max(d.dogCount, 1) : 0,
    eventId: linkedEvent.eventId,
    eventOccurrenceStart: linkedEvent.occurrenceStart,
    pickupNeeded: d.pickupNeeded,
    pickupDetails: d.pickupDetails,
    earlyCheckin: d.earlyCheckin,
    lateCheckout: d.lateCheckout,
    dietaryNotes: d.dietaryNotes,
    plusOneNotes: d.plusOneNotes,
    guestNotes: d.guestNotes,
    hostNotes: d.hostNotes,
    updatedAt: new Date(),
  };
  const db = await getDb();
  let id = d.id;
  if (id) {
    const existing = house.stays.find((s) => s.id === id);
    if (!existing) return { error: "Stay not found." };
    if (existing.status === "approved") {
      const probe = { ...existing, ...values, guests: guestRows(people, d.guestId as number) };
      const w = checkStay(toStayLike(probe, house.userById, house.roomById), ruleContext(house, probe));
      if (hasBlock(w)) return { error: w.filter((x) => x.severity === "block").map((x) => x.message).join(" ") };
    }
    await db.update(schema.stays).set(values).where(eq(schema.stays.id, id));
  } else {
    const [row] = await db.insert(schema.stays).values({ ...values, status: "requested", source: "host" }).returning({ id: schema.stays.id });
    id = row.id;
  }
  const saved = await writeStayGuests(id as number, people, d.guestId as number);
  if (!saved.ok) return { error: saved.error };
  await syncCleaning();
  await calendarTouched("stays");
  refresh();
  redirect(`/stays/${id}`);
}

const decideForm = z.object({ id: idField.refine((v) => v != null, "Missing stay"), override: checkbox });

export async function approveStay(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(decideForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const house = await loadHouse();
  const stay = house.stays.find((s) => s.id === parsed.data.id);
  if (!stay) return { error: "Stay not found." };
  const warnings = checkStay(toStayLike(stay, house.userById, house.roomById), ruleContext(house, stay));
  if (hasBlock(warnings)) {
    return { error: "Cannot approve: " + warnings.filter((w) => w.severity === "block").map((w) => w.message).join(" ") };
  }
  if (warnings.length > 0 && !parsed.data.override) {
    return { error: "Review the warnings and tick “Approve anyway” to continue." };
  }
  const db = await getDb();
  await db.update(schema.stays).set({ status: "approved", decidedAt: new Date(), updatedAt: new Date() }).where(eq(schema.stays.id, stay.id));
  await syncCleaning();
  await calendarTouched("stays");
  refresh();
  return { ok: true, message: "Stay approved." };
}

async function setStatus(fd: FormData, status: "declined" | "cancelled") {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db
    .update(schema.stays)
    .set({ status, decidedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.stays.id, parsed.data.id as number));
  await syncCleaning();
  await calendarTouched("stays");
  refresh();
}

export async function declineStay(fd: FormData) {
  await requireAdmin();
  await setStatus(fd, "declined");
}
export async function cancelStay(fd: FormData) {
  await requireAdmin();
  await setStatus(fd, "cancelled");
}

export async function reopenStay(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db
    .update(schema.stays)
    .set({ status: "requested", decidedAt: null, updatedAt: new Date() })
    .where(eq(schema.stays.id, parsed.data.id as number));
  await syncCleaning();
  await calendarTouched("stays");
  refresh();
}

export async function assignRoom(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), roomId: idField }), fd);
  if (!parsed.ok) return;
  if (await isSpaceId(parsed.data.roomId)) return;
  const db = await getDb();
  await db.update(schema.stays).set({ roomId: parsed.data.roomId, updatedAt: new Date() }).where(eq(schema.stays.id, parsed.data.id as number));
  await syncCleaning();
  await calendarTouched("stays");
  refresh();
}


/** Admin: change who is on a stay (inbox card or stay page). Any number of people; the main guest must be a member. */
export async function setStayGuests(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null, "Missing stay"), guestId: idField.refine((v) => v != null, "Choose a main guest") }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, parsed.data.id as number)))[0];
  if (!stay) return { error: "Stay not found." };
  const people = normalizeGuests([
    { userId: parsed.data.guestId as number },
    ...fd.getAll("guestUserId").map((v) => ({ userId: Number(v) })),
    ...fd.getAll("guestName").map((v) => ({ name: String(v) })),
  ]);
  const ids = people.filter((p): p is { userId: number } => "userId" in p).map((p) => p.userId);
  const found = ids.length ? await db.select({ id: schema.users.id }).from(schema.users).where(inArray(schema.users.id, ids)) : [];
  if (found.length !== ids.length) return { error: "One of those people no longer exists." };
  const saved = await writeStayGuests(stay.id, people, parsed.data.guestId as number);
  if (!saved.ok) return { error: saved.error };
  await calendarTouched("stays");
  refresh();
  return { ok: true, message: `Saved: ${people.length} ${people.length === 1 ? "person" : "people"} on this stay.` };
}
