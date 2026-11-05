"use server";

import { and, eq, inArray, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { adminEmailsFromEnv, checkUserChange, isAdminEmail, type UserChange } from "@/lib/roles";
import { checkbox, idField, optStr, parseForm, reqStr, requireAdmin, optInt, type ActionState } from "@/lib/forms";

const personForm = z.object({
  id: idField,
  name: reqStr("Name"),
  // Optional: without an email a person simply cannot sign in.
  email: z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim().toLowerCase() : null), z.email("Enter a valid email address").nullable()),
  role: z.enum(["admin", "visitor"]).default("visitor"),
  phone: optStr,
  partnerUserId: idField,
  hasDog: checkbox,
  dogNotes: optStr,
  petAllergy: checkbox,
  notes: optStr,
  gppEnabled: checkbox,
});

/** Creates (invites) or edits a person. The email is the sign-in key, so adding a person is how you invite them. */
export async function savePerson(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(personForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  const email = d.email;
  const db = await getDb();
  if (email) {
    const dup = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
    if (dup.some((r) => r.id !== d.id)) return { error: "Someone with that email already exists." };
  }
  if (d.role === "admin" && !email && !d.id) return { error: "Admins sign in with Google, so they need an email." };
  if (d.id && d.partnerUserId === d.id) return { error: "A person cannot be their own partner." };

  const values = {
    name: d.name,
    email,
    phone: d.phone,
    partnerUserId: d.partnerUserId,
    hasDog: d.hasDog,
    dogNotes: d.dogNotes,
    petAllergy: d.petAllergy,
    notes: d.notes,
    gppEnabled: d.gppEnabled,
  };
  let id = d.id;
  if (id) {
    const all = await db.select().from(schema.users);
    const prev = all.find((u) => u.id === id);
    if (!prev) return { error: "Person not found." };
    if (prev.email !== email && isAdminEmail(prev.email, adminEmailsFromEnv())) {
      return { error: "This account is listed in ADMIN_EMAILS; change the env var before changing or removing its email." };
    }
    if (!email && prev.role === "admin") {
      return { error: "Admins sign in with Google, so they need an email. Make them a visitor first." };
    }
    await db.update(schema.users).set(values).where(eq(schema.users.id, id));
    if (prev.partnerUserId && prev.partnerUserId !== d.partnerUserId) {
      await db.update(schema.users).set({ partnerUserId: null }).where(and(eq(schema.users.id, prev.partnerUserId), eq(schema.users.partnerUserId, id)));
    }
  } else {
    const [row] = await db.insert(schema.users).values({ ...values, role: isAdminEmail(email, adminEmailsFromEnv()) ? "admin" : email ? d.role : "visitor" }).returning({ id: schema.users.id });
    id = row.id;
  }
  if (d.partnerUserId) {
    await db.update(schema.users).set({ partnerUserId: id }).where(eq(schema.users.id, d.partnerUserId));
  }
  revalidatePath("/", "layout");
  redirect("/people");
}

async function guarded(id: number, change: UserChange): Promise<ActionState> {
  const db = await getDb();
  const all = await db.select().from(schema.users);
  const check = checkUserChange(all, id, change, adminEmailsFromEnv());
  if (!check.ok) return { error: check.error };
  if ("role" in change) await db.update(schema.users).set({ role: change.role }).where(eq(schema.users.id, id));
  else if ("disabled" in change) await db.update(schema.users).set({ disabled: change.disabled }).where(eq(schema.users.id, id));
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setPersonRole(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), role: z.enum(["admin", "visitor"]) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  if (parsed.data.role === "admin") {
    const db = await getDb();
    const target = (await db.select().from(schema.users).where(eq(schema.users.id, parsed.data.id as number)))[0];
    if (target && !target.email) return { error: "Add an email first - admins sign in with Google." };
  }
  return guarded(parsed.data.id as number, { role: parsed.data.role });
}

export async function setPersonDisabled(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), disabled: checkbox }), fd);
  if (!parsed.ok) return { error: parsed.error };
  return guarded(parsed.data.id as number, { disabled: parsed.data.disabled });
}

export async function deletePerson(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const id = parsed.data.id as number;
  const db = await getDb();
  const all = await db.select().from(schema.users);
  const check = checkUserChange(all, id, { remove: true }, adminEmailsFromEnv());
  if (!check.ok) return { error: check.error };
  const used = await db
    .select({ id: schema.stays.id })
    .from(schema.stays)
    .where(or(eq(schema.stays.guestId, id), eq(schema.stays.partnerGuestId, id)))
    .limit(1);
  const onGuestList = await db.select({ id: schema.stayGuests.id }).from(schema.stayGuests).where(eq(schema.stayGuests.userId, id)).limit(1);
  if (used.length || onGuestList.length) return { error: "This person has stays on record. Disable them instead of deleting." };
  const reqs = await db.select({ id: schema.gameRequests.id }).from(schema.gameRequests).where(eq(schema.gameRequests.requestedById, id)).limit(1);
  if (reqs.length) return { error: "This person has game requests on record. Disable them instead of deleting." };
  await db.update(schema.users).set({ partnerUserId: null }).where(eq(schema.users.partnerUserId, id));
  await db.delete(schema.users).where(eq(schema.users.id, id));
  revalidatePath("/", "layout");
  redirect("/people");
}

const roomForm = z.object({
  id: idField,
  name: reqStr("Name"),
  kind: z.enum(["house", "external", "space"]).default("house"),
  floor: optStr,
  spaceType: z.enum(["bathroom", "kitchen", "living", "bedroom", "outdoor", "utility", "other"]).optional().catch(undefined),
  linkedSpaceIds: z.preprocess((v) => [v ?? []].flat().map(Number).filter((n) => Number.isInteger(n) && n > 0), z.array(z.number())),
  turnoverChecklist: optStr,
  // required for house rooms; optional for external ones (blank = unknown/unlimited)
  sleeps: optInt,
  locationLabel: optStr,
  address: optStr,
  hostContact: optStr,
  link: optStr,
  detailsVisibility: z.enum(["admins_only", "staying_guests", "everyone_signed_in"]).default("staying_guests"),
  viewerIds: z.preprocess((v) => [v ?? []].flat().map(Number).filter((n) => Number.isInteger(n) && n > 0), z.array(z.number())),
  bedDescription: optStr,
  bathroom: optStr,
  dogFriendly: checkbox,
  notes: optStr,
  active: checkbox,
});

export async function saveRoom(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(roomForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const { id, viewerIds, ...rest } = parsed.data;
  if (rest.sleeps != null && rest.sleeps < 1) return { error: "Sleeps must be at least 1." };
  const checklist = (rest.turnoverChecklist ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (rest.kind === "space") rest.sleeps = null;
  if (rest.kind === "house" && rest.sleeps == null) return { error: "Sleeps is required for rooms in the house." };
  if (rest.kind === "external" && !rest.locationLabel) return { error: "Add a short public label, like \"Mia's place\". It is what friends will see." };
  if (rest.link && !/^https?:\/\//i.test(rest.link)) return { error: "The link should start with http:// or https://" };
  // external-only fields are dropped for house rooms
  const db = await getDb();
  let linked: number[] = [];
  if (rest.kind === "house" && rest.linkedSpaceIds.length) {
    const found = await db.select({ id: schema.rooms.id }).from(schema.rooms).where(and(inArray(schema.rooms.id, rest.linkedSpaceIds), eq(schema.rooms.kind, "space")));
    linked = found.map((f) => f.id);
  }
  const common = { floor: rest.floor, spaceType: rest.kind === "space" ? (rest.spaceType ?? "other") : null, linkedSpaceIds: linked, turnoverChecklist: rest.kind !== "external" && checklist.length ? checklist : null };
  const { turnoverChecklist: _t, linkedSpaceIds: _l, floor: _f, spaceType: _s, ...plain } = rest;
  void _t; void _l; void _f; void _s;
  const values =
    rest.kind === "house" ? { ...plain, ...common, locationLabel: null, address: null, hostContact: null, link: null }
    : rest.kind === "space" ? { ...plain, ...common, locationLabel: null, address: null, hostContact: null, link: null, bedDescription: null, bathroom: null, dogFriendly: false }
    : { ...plain, ...common, floor: null, linkedSpaceIds: [] as number[] };
  let roomId = id;
  if (id) {
    await db.update(schema.rooms).set(values).where(eq(schema.rooms.id, id));
  } else {
    const all = await db.select({ s: schema.rooms.sortOrder }).from(schema.rooms);
    const next = all.reduce((m, r) => Math.max(m, r.s), 0) + 1;
    const [row] = await db.insert(schema.rooms).values({ ...values, sortOrder: next }).returning({ id: schema.rooms.id });
    roomId = row.id;
  }
  // "Also show to" (external rooms only)
  await db.delete(schema.roomDetailViewers).where(eq(schema.roomDetailViewers.roomId, roomId as number));
  if (values.kind === "external" && viewerIds.length) {
    const real = await db.select({ id: schema.users.id }).from(schema.users).where(inArray(schema.users.id, viewerIds));
    if (real.length) await db.insert(schema.roomDetailViewers).values(real.map((u) => ({ roomId: roomId as number, userId: u.id })));
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "Room saved." };
}

export async function moveRoom(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), dir: z.enum(["up", "down"]) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  const rooms = await db.select().from(schema.rooms);
  rooms.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const i = rooms.findIndex((r) => r.id === parsed.data.id);
  if (i < 0) return;
  // swap with the nearest room of the same kind (house rooms and external rooms are listed separately)
  let j = i;
  do j += parsed.data.dir === "up" ? -1 : 1;
  while (j >= 0 && j < rooms.length && rooms[j].kind !== rooms[i].kind);
  if (j < 0 || j >= rooms.length) return;
  [rooms[i], rooms[j]] = [rooms[j], rooms[i]];
  for (let k = 0; k < rooms.length; k++) {
    if (rooms[k].sortOrder !== k + 1) await db.update(schema.rooms).set({ sortOrder: k + 1 }).where(eq(schema.rooms.id, rooms[k].id));
  }
  revalidatePath("/", "layout");
}

export async function deleteRoom(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const id = parsed.data.id as number;
  const db = await getDb();
  const used = await db.select({ id: schema.stays.id }).from(schema.stays).where(eq(schema.stays.roomId, id)).limit(1);
  if (used.length) return; // UI only offers delete for unused rooms; otherwise archive
  await db.delete(schema.rooms).where(eq(schema.rooms.id, id));
  revalidatePath("/", "layout");
}
