import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { SessionUser } from "./authz";
import type { AvOptions } from "./availability";
import { ensureSettings, loadHouse, partySizeOf } from "./data";
import { resolveGameTarget } from "./expansions-data";
import { notifyAdmins } from "./notify";
import { RATE_LIMIT_MESSAGE, allowCreate } from "./ratelimit";
import { requestHeadsUp, validateRequestWindow } from "./requests";
import { hasGuest, normalizeGuests, writeStayGuests, type GuestInput } from "./stay-guests";
import { parseLocalInput } from "./time";

/**
 * What a visitor may do, as plain functions: the server actions in actions/portal.ts and the assistant's visitor tools both call these,
 * so validation, rate limits and admin notifications are identical whichever front door is used.
 */
type Visitor = Pick<SessionUser, "id" | "name">;

/* ---------------- stay requests ---------------- */

export interface StayRequestInput {
  /** "yyyy-MM-ddTHH:mm" wall-clock time in the house time zone */
  arriveAt: string;
  departAt: string;
  withPartner: boolean;
  placeMode: "palace" | "room" | "elsewhere";
  preferredRoomId: number | null;
  elsewhereLabel: string | null;
  elsewhereAddress: string | null;
  bringingDog: boolean;
  dogCount: number | null;
  pickupNeeded: boolean;
  pickupDetails: string | null;
  earlyCheckin: boolean;
  lateCheckout: boolean;
  dietaryNotes: string | null;
  plusOneNotes: string | null;
  /** "12" for a one-off event, "12@2026-11-06T00:00:00.000Z" for an occurrence */
  event?: string;
  visibility: "public" | "private";
  guestNotes: string | null;
  /** other members on the request (accounts only) */
  guestUserIds: number[];
  /** extra people who are not in the system */
  guestNames: string[];
}

/** "12" for a one-off event, "12@2026-11-06T00:00:00.000Z" for an occurrence. */
function parseEventRef(v: string | undefined): { eventId: number; start: Date | null } | null {
  if (!v) return null;
  const [idPart, startPart] = v.split("@");
  const eventId = Number(idPart);
  if (!Number.isInteger(eventId) || eventId <= 0) return null;
  const d = startPart ? new Date(startPart) : null;
  return { eventId, start: d && !Number.isNaN(d.getTime()) ? d : null };
}

export async function buildStayValues(user: Visitor, d: StayRequestInput): Promise<{ error: string } | { values: Record<string, unknown>; people: GuestInput[] }> {
  const settings = await ensureSettings();
  const tz = settings.timezone;
  const arriveAt = parseLocalInput(d.arriveAt, tz);
  const departAt = parseLocalInput(d.departAt, tz);
  const bad = validateRequestWindow(arriveAt, departAt, new Date(), { maxNights: settings.maxRequestNights, maxAheadDays: settings.maxRequestAheadDays });
  if (bad) return { error: bad };
  const db = await getDb();
  const me = (await db.select().from(schema.users).where(eq(schema.users.id, user.id)))[0];
  let partnerGuestId: number | null = null;
  if (d.withPartner) {
    if (!me?.partnerUserId) return { error: "No partner is linked to your profile yet. Ask the hosts to link them, or leave this unticked." };
    partnerGuestId = me.partnerUserId;
  }
  // who's coming: me, my linked partner, other members I pick (accounts only), and extra names
  const wanted = d.guestUserIds.filter((n) => Number.isInteger(n) && n > 0 && n !== user.id && n !== partnerGuestId);
  const members = wanted.length ? await db.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, wanted), eq(schema.users.disabled, false))) : [];
  const people = normalizeGuests([
    { userId: user.id },
    ...(partnerGuestId ? [{ userId: partnerGuestId }] : []),
    ...members.map((m) => ({ userId: m.id })),
    ...d.guestNames.map((v) => ({ name: String(v) })),
  ]);
  let preferredRoomId: number | null = null;
  let staysElsewhere = false;
  if (d.placeMode === "room") {
    if (!settings.guestsCanChooseRoom) return { error: "The hosts pick the room for you." };
    const room = d.preferredRoomId ? (await db.select().from(schema.rooms).where(eq(schema.rooms.id, d.preferredRoomId)))[0] : undefined;
    if (!room || room.kind !== "house" || !room.active) return { error: "Choose one of the house rooms." };
    preferredRoomId = room.id;
  } else if (d.placeMode === "elsewhere") {
    if (!d.elsewhereLabel) return { error: "Tell us where you are staying (for example “Mia's place”)." };
    staysElsewhere = true;
  }
  const ref = parseEventRef(d.event);
  let eventId: number | null = null;
  let eventOccurrenceStart: Date | null = null;
  if (ref) {
    const ev = (await db.select().from(schema.events).where(eq(schema.events.id, ref.eventId)))[0];
    if (!ev || ev.status !== "confirmed" || ev.visibility !== "public") return { error: "That event isn't available to attach." };
    eventId = ev.id;
    eventOccurrenceStart = ref.start;
  }
  return {
    people,
    values: {
      guestId: user.id,
      partnerGuestId,
      roomId: null,
      preferredRoomId,
      staysElsewhere,
      elsewhereLabel: staysElsewhere ? d.elsewhereLabel : null,
      elsewhereAddress: staysElsewhere ? d.elsewhereAddress : null,
      arriveAt,
      departAt,
      visibility: d.visibility,
      bringingDog: d.bringingDog,
      dogCount: d.bringingDog ? Math.min(Math.max(d.dogCount ?? 1, 1), 5) : 0,
      eventId,
      eventOccurrenceStart,
      pickupNeeded: d.pickupNeeded,
      pickupDetails: d.pickupNeeded ? d.pickupDetails : null,
      earlyCheckin: d.earlyCheckin,
      lateCheckout: d.lateCheckout,
      dietaryNotes: d.dietaryNotes,
      plusOneNotes: d.plusOneNotes,
      guestNotes: d.guestNotes,
      updatedAt: new Date(),
    },
  };
}

/** Create a REQUESTED stay (the hosts approve it): validates, applies the per-user daily limit, writes the guests and notifies the admins. */
export async function submitStayRequest(user: Visitor, d: StayRequestInput): Promise<{ error: string } | { id: number; people: number }> {
  const built = await buildStayValues(user, d);
  if ("error" in built) return { error: built.error };
  if (!(await allowCreate(user.id, "stay_request"))) return { error: RATE_LIMIT_MESSAGE };
  const db = await getDb();
  const [row] = await db
    .insert(schema.stays)
    .values({ ...(built.values as object), status: "requested", source: "guest" } as typeof schema.stays.$inferInsert)
    .returning({ id: schema.stays.id });
  await writeStayGuests(row.id, built.people, user.id);
  await notifyAdmins({ kind: "request", category: "requests", title: `${user.name.split(/\s+/)[0]} requested a stay${built.people.length > 1 ? ` (${built.people.length} people)` : ""}`, body: "Open the inbox to review warnings and assign a room.", href: `/requests?id=stay-${row.id}`, dedupeKey: `request:stay:${row.id}` });
  return { id: row.id, people: built.people.length };
}

/* ---------------- heads-ups for a date range (text only, no names) ---------------- */

export function avOptionsOf(house: Awaited<ReturnType<typeof loadHouse>>, approved: Awaited<ReturnType<typeof loadHouse>>["stays"]): AvOptions {
  return {
    stays: approved.map((s) => ({ arriveAt: s.arriveAt, departAt: s.departAt, partySize: partySizeOf(s), roomId: s.roomId, external: s.roomId != null && house.roomById.get(s.roomId)?.kind === "external" })),
    blocks: house.availability,
    maxOccupancy: house.settings.maxOccupancy,
    houseRoomIds: house.rooms.filter((r) => r.kind === "house" && r.active).map((r) => r.id),
  };
}

export async function computeHeadsUp(arriveAt: string, departAt: string, bringingDog: boolean): Promise<string[]> {
  const house = await loadHouse();
  const tz = house.settings.timezone;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(arriveAt) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(departAt)) return [];
  const a = parseLocalInput(arriveAt, tz);
  const b = parseLocalInput(departAt, tz);
  if (b <= a) return [];
  const approved = house.stays.filter((s) => s.status === "approved");
  const av = avOptionsOf(house, approved);
  const dogStays = approved.filter((s) => s.bringingDog && !(s.roomId && house.roomById.get(s.roomId)?.kind === "external"));
  return requestHeadsUp({ arriveAt: a, departAt: b, tz, bringingDog, av, dogStays });
}

/* ---------------- RSVP ---------------- */

/** Set (or clear) a person's answer for one occurrence of a confirmed, public event. Returns false when the event is not one a visitor can see. */
export async function setRsvp(userId: number, eventId: number, occurrenceStart: Date, answer: "yes" | "maybe" | "no" | "clear"): Promise<boolean> {
  const db = await getDb();
  const ev = (await db.select().from(schema.events).where(eq(schema.events.id, eventId)))[0];
  if (!ev || ev.status !== "confirmed" || ev.visibility !== "public") return false;
  await db.delete(schema.eventRsvps).where(and(eq(schema.eventRsvps.eventId, ev.id), eq(schema.eventRsvps.userId, userId), eq(schema.eventRsvps.occurrenceStart, occurrenceStart)));
  if (answer !== "clear") await db.insert(schema.eventRsvps).values({ eventId: ev.id, userId, occurrenceStart, rsvp: answer });
  return true;
}

/* ---------------- game requests ---------------- */

export interface GameRequestInput {
  gameId: number;
  kind: "suggest" | "reserve";
  forDate: string | null;
  stayId: number | null;
  note: string | null;
  expansionIds: number[];
}

export async function submitGameRequest(user: Visitor, d: GameRequestInput): Promise<{ error: string } | { message: string; gameName: string }> {
  const db = await getDb();
  const target = await resolveGameTarget(d.gameId, d.expansionIds.filter((n) => Number.isInteger(n) && n > 0));
  if (!target) return { error: "Game not found." };
  const game = (await db.select().from(schema.games).where(eq(schema.games.id, target.gameId)))[0];
  if (!game) return { error: "Game not found." };
  let forDate = d.forDate;
  let stayId: number | null = null;
  if (d.stayId) {
    const stay = (await db.select().from(schema.stays).where(eq(schema.stays.id, d.stayId)))[0];
    if (!stay || !hasGuest(stay, user.id)) return { error: "That isn't one of your stays." };
    stayId = stay.id;
  }
  if (d.kind === "reserve" && !forDate) return { error: "Choose a date to reserve the game for." };
  if (d.kind === "suggest") forDate = null;
  if (!(await allowCreate(user.id, "game_request"))) return { error: RATE_LIMIT_MESSAGE };
  const [row] = await db.insert(schema.gameRequests).values({ gameId: game.id, expansionIds: target.expansionIds, requestedById: user.id, kind: d.kind, stayId, forDate, note: d.note, status: "pending" }).returning({ id: schema.gameRequests.id });
  await notifyAdmins({ kind: "game", category: "requests", title: `${user.name.split(/\s+/)[0]} ${d.kind === "reserve" ? "wants to reserve" : "suggests"} ${game.name}`, href: `/requests?id=game-${row.id}`, dedupeKey: `request:game:${row.id}` });
  return { message: d.kind === "reserve" ? "Reservation requested." : "Suggestion sent.", gameName: game.name };
}
