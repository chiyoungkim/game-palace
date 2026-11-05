import { asc, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { getDb, schema } from "@/db";
import type { CheckContext, StayLike } from "@/lib/rules";
import { attachGuests, guestNamesOf, guestUserIds, joinNames, partyOf, type StayGuestRow } from "./stay-guests";

export type Settings = typeof schema.settings.$inferSelect;
export type User = typeof schema.users.$inferSelect;
export type AnyRoom = typeof schema.rooms.$inferSelect;
/** A bookable room (spaces never reach code that takes a Room). */
export type Room = Omit<AnyRoom, "kind"> & { kind: "house" | "external" };
export type Space = Omit<AnyRoom, "kind"> & { kind: "space" };
/** A stay row plus everyone on it (`guests`, from stay_guests; optional only for hand-built fixtures). */
export type Stay = typeof schema.stays.$inferSelect & { guests?: StayGuestRow[] };
export type HostBlock = typeof schema.hostAvailability.$inferSelect;
export type EventRow = typeof schema.events.$inferSelect;
export type Task = typeof schema.cleaningTasks.$inferSelect;
export type Supply = typeof schema.supplyItems.$inferSelect;
export type Game = typeof schema.games.$inferSelect;
export type GameRequest = typeof schema.gameRequests.$inferSelect;

export const newToken = () => randomBytes(24).toString("hex");

export async function ensureSettings(): Promise<Settings> {
  const db = await getDb();
  const rows = await db.select().from(schema.settings).limit(1);
  if (rows[0]) return rows[0];
  const [created] = await db.insert(schema.settings).values({ icsToken: newToken() }).returning();
  return created;
}

export async function loadHouse() {
  const db = await getDb();
  const settings = await ensureSettings();
  const [allRooms, users, stays, availability, events, supplies, overrides] = await Promise.all([
    db.select().from(schema.rooms).orderBy(asc(schema.rooms.sortOrder), asc(schema.rooms.id)),
    db.select().from(schema.users).orderBy(asc(schema.users.name)),
    db.select().from(schema.stays).orderBy(asc(schema.stays.arriveAt)),
    db.select().from(schema.hostAvailability).orderBy(asc(schema.hostAvailability.startAt)),
    db.select().from(schema.events).orderBy(asc(schema.events.startAt)),
    db.select().from(schema.supplyItems).orderBy(asc(schema.supplyItems.name)),
    db.select().from(schema.eventOccurrenceOverrides),
  ]);
  // spaces (kitchen, bathrooms, yard…) are never bookable: every consumer of `rooms` is automatically space-free
  const rooms = allRooms.filter((r) => r.kind !== "space") as Room[];
  const spaces = allRooms.filter((r) => r.kind === "space") as Space[];
  return {
    settings,
    rooms,
    spaces,
    users,
    stays: await attachGuests(stays),
    availability,
    events,
    overrides,
    supplies,
    userById: new Map(users.map((u) => [u.id, u])),
    roomById: new Map(rooms.map((r) => [r.id, r])),
    spaceById: new Map(spaces.map((r) => [r.id, r])),
  };
}
export type House = Awaited<ReturnType<typeof loadHouse>>;

/** True when the id is a space (kitchen, bathroom…): spaces can never be booked. */
export async function isSpaceId(id: number | null | undefined): Promise<boolean> {
  if (id == null) return false;
  const db = await getDb();
  const r = (await db.select({ kind: schema.rooms.kind }).from(schema.rooms).where(eq(schema.rooms.id, id)))[0];
  return r?.kind === "space";
}

/** Everyone on the stay, members and name-only guests. */
export const partySizeOf = (s: Pick<Stay, "guestId" | "partnerGuestId" | "guests">) => partyOf(s);

export function toStayLike(s: Stay, userById: Map<number, User>, roomById?: Map<number, Room>): StayLike {
  return {
    id: s.id,
    roomId: s.roomId,
    arriveAt: s.arriveAt,
    departAt: s.departAt,
    partySize: partySizeOf(s),
    bringingDog: s.bringingDog,
    dogCount: s.bringingDog ? Math.max(s.dogCount, 1) : 0,
    petAllergy: guestUserIds(s).some((id) => !!userById.get(id)?.petAllergy),
    label: joinNames(guestNamesOf(s, userById, { firstOnly: true })),
    external: s.roomId != null && roomById?.get(s.roomId)?.kind === "external",
  };
}

export function ruleContext(house: House, stay: Pick<Stay, "roomId">): CheckContext {
  return {
    room: stay.roomId ? (house.roomById.get(stay.roomId) ?? null) : null,
    approvedStays: house.stays.filter((s) => s.status === "approved").map((s) => toStayLike(s, house.userById, house.roomById)),
    availability: house.availability,
    settings: house.settings,
  };
}

export function guestLabel(s: Stay, userById: Map<number, User>): string {
  const names = guestNamesOf(s, userById);
  if (names.length === 0) return "Unknown";
  // one person: the full name; a party: first names ("Alex, Sam & Jo")
  return names.length === 1 ? names[0] : joinNames(guestNamesOf(s, userById, { firstOnly: true }));
}

export const isLow = (s: Pick<Supply, "quantity" | "lowThreshold">) => s.quantity <= s.lowThreshold;

/**
 * Where a stay is, for display. External rooms show only their PUBLIC locationLabel (never address/contact/link);
 * house rooms show the room name; no room = "room TBD".
 */
export function stayPlace(roomId: number | null, roomById: Map<number, Room>): { place: "house" | "external"; label: string } {
  const r = roomId ? roomById.get(roomId) : undefined;
  if (!r) return { place: "house", label: "room TBD" };
  if (r.kind === "external") return { place: "external", label: r.locationLabel?.trim() || r.name };
  return { place: "house", label: r.name };
}
