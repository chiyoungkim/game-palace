import { loadOpenPolls } from "./polls-data";
import { asc, desc, eq, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { SessionUser } from "./authz";
import { monthAvailability, type AvOptions, type DayStatus } from "./availability";
import { loadHouse, partySizeOf, type House } from "./data";
import { allowedVisibilities, canSeeGuideSection, type GuideVisibility } from "./guide";
import { expandEvents, type EventOccurrence } from "./occurrences";
import { countdownDays, googleCalendarLink, othersAround, publicStaysBetween, reservedDates, rsvpSummary, stayBucket, type Around, type PRoomLabel, type ReservedDate, type RsvpSummary } from "./portal";
import { buildMyStays, type MyStay } from "./visitor";
import { canAccessThread } from "./threads";
import { dayKey } from "./time";
import { attachGuests, guestRowsOf, guestUserIds, hasGuest, joinNames } from "./stay-guests";

type Viewer = Pick<SessionUser, "id" | "role" | "name">;

const nameMap = (house: House) => new Map(house.users.map((u) => [u.id, u.name]));
const roomLabels = (house: House) => new Map<number, PRoomLabel>(house.rooms.map((r) => [r.id, { id: r.id, name: r.name, kind: r.kind, locationLabel: r.locationLabel }]));

/** Public, confirmed, non-cancelled occurrences in a range. The only event shape guests ever browse. */
export function publicOccurrences(house: House, from: Date, to: Date): EventOccurrence[] {
  return expandEvents(house.events.filter((e) => e.status === "confirmed" && e.visibility === "public"), house.overrides, { from, to }, house.settings.timezone).filter((o) => o.status !== "cancelled");
}

export interface GuestEvent {
  eventId: number;
  /** occurrence identity (ISO) */
  occ: string;
  title: string;
  kind: string;
  startAt: Date;
  endAt: Date;
  recurring: boolean;
  rsvp: RsvpSummary;
}

async function loadRsvps() {
  const db = await getDb();
  return db.select().from(schema.eventRsvps);
}

function toGuestEvents(viewer: Viewer, occs: EventOccurrence[], rsvps: Awaited<ReturnType<typeof loadRsvps>>, house: House): GuestEvent[] {
  const names = nameMap(house);
  const active = new Set(house.users.filter((u) => !u.disabled).map((u) => u.id));
  return occs.map((o) => ({
    eventId: o.eventId,
    occ: o.originalStart.toISOString(),
    title: o.title,
    kind: o.event.kind,
    startAt: o.startAt,
    endAt: o.endAt,
    recurring: o.recurring,
    rsvp: rsvpSummary(rsvps, viewer.id, o.eventId, o.originalStart, names, active),
  }));
}

export async function loadGuestEvents(viewer: Viewer, now: Date, days = 120): Promise<GuestEvent[]> {
  const house = await loadHouse();
  const occs = publicOccurrences(house, new Date(now.getTime() - 3600_000), new Date(now.getTime() + days * 86400_000)).filter((o) => o.endAt >= now);
  return toGuestEvents(viewer, occs, await loadRsvps(), house);
}

export async function loadGuestEvent(viewer: Viewer, eventId: number, occ: string | null, now: Date): Promise<{ ev: GuestEvent; games: string[] } | null> {
  const house = await loadHouse();
  const all = publicOccurrences(house, new Date(now.getTime() - 90 * 86400_000), new Date(now.getTime() + 400 * 86400_000)).filter((o) => o.eventId === eventId);
  let hit = occ ? all.find((o) => o.originalStart.toISOString() === occ) : undefined;
  if (!hit) hit = all.find((o) => o.endAt >= now) ?? all[0];
  if (!hit) return null;
  const db = await getDb();
  const games = await db.select({ name: schema.games.name }).from(schema.eventGames).innerJoin(schema.games, eq(schema.games.id, schema.eventGames.gameId)).where(eq(schema.eventGames.eventId, eventId));
  const [ev] = toGuestEvents(viewer, [hit], await loadRsvps(), house);
  return { ev, games: games.map((g) => g.name) };
}

/* ---------------- stays ---------------- */

export interface StayCard extends MyStay {
  bucket: "upcoming" | "pending" | "past";
  withPartner: string | null;
  dog: boolean;
  visibility: string;
  cancelled: boolean;
  declined: boolean;
  pendingChange: { id: number; summary: string } | null;
}

async function myStayCards(viewer: Viewer, house: House, now: Date): Promise<StayCard[]> {
  const db = await getDb();
  const [viewers, changes] = await Promise.all([db.select().from(schema.roomDetailViewers), db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.status, "pending"))]);
  const mine = house.stays.filter((s) => hasGuest(s, viewer.id));
  const detailed = buildMyStays({ id: viewer.id, role: viewer.role }, house.stays, house.rooms, viewers, now);
  const detailById = new Map(detailed.map((d) => [d.id, d]));
  const cards: StayCard[] = [];
  for (const s of mine) {
    const b = stayBucket(s, now);
    if (!b) continue;
    const base = detailById.get(s.id);
    const room = s.roomId ? house.roomById.get(s.roomId) : undefined;
    const external = room?.kind === "external";
    const place = room ? (external ? room.locationLabel?.trim() || room.name : room.name) : s.staysElsewhere && s.elsewhereLabel ? `${s.elsewhereLabel} (requested)` : "Room to be confirmed";
    const ch = changes.find((c) => c.stayId === s.id);
    // everyone else on the stay (first names; name-only guests included)
    const others = guestRowsOf(s).filter((g) => g.userId !== viewer.id).map((g) => (g.userId != null ? (house.userById.get(g.userId)?.name ?? "Someone") : (g.guestName ?? "Guest")).split(/\s+/)[0]);
    cards.push({
      id: s.id,
      status: s.status as "approved" | "requested",
      arriveAt: s.arriveAt,
      departAt: s.departAt,
      place: base?.place ?? place,
      external: base?.external ?? external,
      details: base?.details ?? null,
      bucket: b,
      withPartner: others.length ? joinNames(others) : null,
      dog: s.bringingDog,
      visibility: s.visibility,
      cancelled: s.status === "cancelled",
      declined: s.status === "declined",
      pendingChange: ch ? { id: ch.id, summary: ch.proposedCancel ? "Cancel this stay" : "Change requested" } : null,
    });
  }
  return cards.sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime());
}

export async function loadMyStays(viewer: Viewer, now: Date) {
  const house = await loadHouse();
  const cards = await myStayCards(viewer, house, now);
  return {
    tz: house.settings.timezone,
    upcoming: cards.filter((c) => c.bucket === "upcoming"),
    pending: cards.filter((c) => c.bucket === "pending"),
    past: cards.filter((c) => c.bucket === "past").reverse(),
  };
}

export interface GuideItem {
  id: number;
  title: string;
  body: string;
  visibility: string;
}

/** The stays + house room ids that decide who counts as "staying" (shared by the guide, the hosts' notes and the assistant). */
async function stayingContext() {
  const db = await getDb();
  const [stays, rooms] = await Promise.all([
    db.select().from(schema.stays).then((r) => attachGuests(r)),
    db.select().from(schema.rooms).where(ne(schema.rooms.kind, "space")).then((r) => r as import("@/lib/data").Room[]),
  ]);
  return { stays, houseIds: new Set(rooms.filter((r) => r.kind === "house").map((r) => r.id)) };
}

/** Which visibilities this person may read right now (allowedVisibilities: the one shared rule). */
export async function loadAllowedVisibilities(viewer: Viewer, now: Date): Promise<GuideVisibility[]> {
  const { stays, houseIds } = await stayingContext();
  return allowedVisibilities(viewer, stays, houseIds, now);
}

export async function loadGuide(viewer: Viewer, now: Date): Promise<GuideItem[]> {
  const db = await getDb();
  const [sections, ctx] = await Promise.all([db.select().from(schema.houseGuideSections).orderBy(asc(schema.houseGuideSections.sortOrder), asc(schema.houseGuideSections.id)), stayingContext()]);
  return sections.filter((s) => canSeeGuideSection(viewer, s, ctx.stays, ctx.houseIds, now)).map((s) => ({ id: s.id, title: s.title, body: s.body, visibility: s.visibility }));
}

export interface CommentView {
  id: number;
  author: string;
  mine: boolean;
  fromHost: boolean;
  body: string;
  createdAt: Date;
}

export async function loadThread(viewer: Viewer, type: "stay" | "change" | "game" | "event", id: number): Promise<CommentView[] | null> {
  const access = await canAccessThread(viewer, type, id);
  if (!access.ok) return null;
  const db = await getDb();
  const rows = await db.select().from(schema.requestComments).where(eq(schema.requestComments.subjectType, type)).orderBy(asc(schema.requestComments.createdAt), asc(schema.requestComments.id));
  const users = await db.select({ id: schema.users.id, name: schema.users.name, role: schema.users.role }).from(schema.users);
  const byId = new Map(users.map((u) => [u.id, u]));
  return rows
    .filter((r) => r.subjectId === id)
    .map((r) => {
      const u = r.authorId ? byId.get(r.authorId) : undefined;
      return { id: r.id, author: u ? u.name.split(/\s+/)[0] : "Someone", mine: r.authorId === viewer.id, fromHost: u?.role === "admin", body: r.body, createdAt: r.createdAt };
    });
}

export interface StayDetail {
  tz: string;
  stay: StayCard;
  /** the person who made the request (the main guest) may edit or withdraw it; other guests on the stay can only view it */
  isRequester: boolean;
  raw: { arriveAt: Date; departAt: Date; bringingDog: boolean; dogCount: number; pickupNeeded: boolean; pickupDetails: string | null; earlyCheckin: boolean; lateCheckout: boolean; dietaryNotes: string | null; plusOneNotes: string | null; guestNotes: string | null; staysElsewhere: boolean; elsewhereLabel: string | null; elsewhereAddress: string | null; preferredRoomId: number | null; eventId: number | null; eventOccurrenceStart: Date | null; withPartner: boolean; extraUserIds: number[]; extraNames: string[] };
  around: Around[];
  events: GuestEvent[];
  games: { id: number; game: string; kind: string; forDate: string | null; status: string }[];
  guide: GuideItem[];
  thread: CommentView[];
  changeThreadId: number | null;
  changeSummary: string | null;
  changeNote: string | null;
  googleLink: string;
  houseName: string;
}

/** Everything on the stay-detail page. null (-> 404) unless the viewer is the guest or partner (admins excluded: they use /stays). */
export async function loadStayDetail(viewer: Viewer, stayId: number, now: Date): Promise<StayDetail | null> {
  const house = await loadHouse();
  const s = house.stays.find((x) => x.id === stayId);
  if (!s || !hasGuest(s, viewer.id)) return null;
  const cards = await myStayCards(viewer, house, now);
  const card = cards.find((c) => c.id === stayId);
  if (!card) return null;
  const db = await getDb();
  const names = nameMap(house);
  const rooms = roomLabels(house);
  const around = s.status === "approved" ? othersAround(viewer.id, s, house.stays, names, rooms) : [];
  const occs = s.status === "approved" || s.status === "requested" ? publicOccurrences(house, s.arriveAt, s.departAt) : [];
  const events = toGuestEvents(viewer, occs, await loadRsvps(), house);
  const gameRows = await db.select({ id: schema.gameRequests.id, game: schema.games.name, kind: schema.gameRequests.kind, forDate: schema.gameRequests.forDate, status: schema.gameRequests.status, stayId: schema.gameRequests.stayId, by: schema.gameRequests.requestedById }).from(schema.gameRequests).innerJoin(schema.games, eq(schema.games.id, schema.gameRequests.gameId));
  const games = gameRows.filter((g) => g.stayId === stayId && (g.by === viewer.id || hasGuest(s, viewer.id)) && g.status !== "cancelled");
  const guide = await loadGuide(viewer, now);
  const thread = (await loadThread(viewer, "stay", stayId)) ?? [];
  const change = (await db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.stayId, stayId)).orderBy(desc(schema.stayChangeRequests.id)))[0];
  const place = card.details?.address ?? null;
  return {
    tz: house.settings.timezone,
    stay: card,
    isRequester: s.guestId === viewer.id,
    raw: {
      arriveAt: s.arriveAt, departAt: s.departAt, bringingDog: s.bringingDog, dogCount: s.dogCount, pickupNeeded: s.pickupNeeded, pickupDetails: s.pickupDetails, earlyCheckin: s.earlyCheckin, lateCheckout: s.lateCheckout,
      dietaryNotes: s.dietaryNotes, plusOneNotes: s.plusOneNotes, guestNotes: s.guestNotes, staysElsewhere: s.staysElsewhere, elsewhereLabel: s.elsewhereLabel, elsewhereAddress: s.elsewhereAddress, preferredRoomId: s.preferredRoomId,
      eventId: s.eventId, eventOccurrenceStart: s.eventOccurrenceStart, withPartner: hasGuest(s, house.userById.get(viewer.id)?.partnerUserId),
      extraUserIds: guestUserIds(s).filter((id) => id !== viewer.id && id !== house.userById.get(viewer.id)?.partnerUserId),
      extraNames: guestRowsOf(s).filter((g) => g.userId == null).map((g) => g.guestName ?? ""),
    },
    around,
    events,
    games: games.map((g) => ({ id: g.id, game: g.game, kind: g.kind, forDate: g.forDate, status: g.status })),
    guide: card.status === "approved" ? guide : guide.filter((g) => g.visibility === "everyone_signed_in"),
    thread,
    changeThreadId: change?.id ?? null,
    changeSummary: change ? (change.proposedCancel ? "Cancel this stay" : "Change request") : null,
    changeNote: change?.note ?? null,
    googleLink: googleCalendarLink(`Game Palace: ${house.settings.houseName}`, s.arriveAt, s.departAt, "See your stay details in the Game Palace app.", place),
    houseName: house.settings.houseName,
  };
}

/* ---------------- availability + request form ---------------- */

export function avOptions(house: House): AvOptions {
  const approved = house.stays.filter((s) => s.status === "approved");
  return {
    stays: approved.map((s) => ({ arriveAt: s.arriveAt, departAt: s.departAt, partySize: partySizeOf(s), roomId: s.roomId, external: s.roomId != null && house.roomById.get(s.roomId)?.kind === "external" })),
    blocks: house.availability,
    maxOccupancy: house.settings.maxOccupancy,
    houseRoomIds: house.rooms.filter((r) => r.kind === "house" && r.active).map((r) => r.id),
  };
}

export interface GuestAvailability {
  tz: string;
  month: string;
  days: Record<string, DayStatus>;
  around: Around[];
}
export async function loadGuestAvailability(viewer: Viewer, month: string): Promise<GuestAvailability> {
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1) - 86400_000);
  const to = new Date(Date.UTC(y, m, 1) + 86400_000);
  return { tz, month, days: monthAvailability(month, tz, avOptions(house)), around: publicStaysBetween(viewer.id, house.stays, nameMap(house), roomLabels(house), from, to) };
}

export interface RequestFormData {
  tz: string;
  houseName: string;
  rooms: { id: number; name: string; dogFriendly: boolean; sleeps: number | null }[];
  canChooseRoom: boolean;
  maxNights: number;
  partner: string | null;
  partnerId: number | null;
  /** members with an account who can be added to a request: first name + last initial only (no emails) */
  members: { id: number; name: string }[];
  defaults: { dietaryNotes: string | null; preferredRoomId: number | null; hasDog: boolean };
  events: { value: string; label: string; startAt: Date }[];
}
/** "Alex Kim" -> "Alex K." (what other visitors may see of a member's name). */
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

export async function loadRequestForm(viewer: Viewer, now: Date): Promise<RequestFormData> {
  const house = await loadHouse();
  const me = house.userById.get(viewer.id);
  const occs = publicOccurrences(house, now, new Date(now.getTime() + house.settings.maxRequestAheadDays * 86400_000));
  return {
    tz: house.settings.timezone,
    houseName: house.settings.houseName,
    rooms: house.rooms.filter((r) => r.kind === "house" && r.active).map((r) => ({ id: r.id, name: r.name, dogFriendly: r.dogFriendly, sleeps: r.sleeps })),
    canChooseRoom: house.settings.guestsCanChooseRoom,
    maxNights: house.settings.maxRequestNights,
    partner: me?.partnerUserId ? (house.userById.get(me.partnerUserId)?.name.split(/\s+/)[0] ?? null) : null,
    partnerId: me?.partnerUserId ?? null,
    members: house.users.filter((u) => !u.disabled && !!u.email && u.id !== viewer.id).map((u) => ({ id: u.id, name: shortName(u.name) })).sort((a, b) => a.name.localeCompare(b.name)),
    defaults: { dietaryNotes: me?.dietaryNotes ?? null, preferredRoomId: me?.preferredRoomId ?? null, hasDog: !!me?.hasDog },
    events: occs.map((o) => ({ value: `${o.eventId}@${o.originalStart.toISOString()}`, label: o.title, startAt: o.startAt })),
  };
}

/* ---------------- library ---------------- */

export async function loadGuestLibrary(viewer: Viewer, now: Date) {
  const house = await loadHouse();
  const db = await getDb();
  const [games, reqs] = await Promise.all([db.select({ id: schema.games.id, name: schema.games.name }).from(schema.games).orderBy(asc(schema.games.name)), db.select().from(schema.gameRequests)]);
  const gameById = new Map(games.map((g) => [g.id, g]));
  const myStays = (await myStayCards(viewer, house, now)).filter((c) => c.bucket !== "past").map((c) => ({ id: c.id, arriveAt: c.arriveAt, departAt: c.departAt }));
  const mine = reqs
    .filter((r) => r.requestedById === viewer.id && r.status !== "cancelled")
    .sort((a, b) => b.id - a.id)
    .map((r) => ({ id: r.id, gameName: gameById.get(r.gameId)?.name ?? "A game", expansions: (r.expansionIds ?? []).map((x) => gameById.get(x)?.name).filter((n): n is string => !!n), kind: r.kind, status: r.status, forDate: r.forDate, decisionNote: r.decisionNote }));
  const reserved: ReservedDate[] = reservedDates(reqs, dayKey(now, house.settings.timezone));
  return { tz: house.settings.timezone, mine, reserved, myStays };
}

/* ---------------- home ---------------- */

export async function loadHome(viewer: Viewer, now: Date) {
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const db = await getDb();
  const cards = await myStayCards(viewer, house, now);
  const next = cards.find((c) => c.bucket === "upcoming");
  const week = new Date(now.getTime() + 7 * 86400_000);
  const inTown = publicStaysBetween(viewer.id, house.stays, nameMap(house), roomLabels(house), now, week);
  const events = toGuestEvents(viewer, publicOccurrences(house, now, new Date(now.getTime() + 30 * 86400_000)).filter((o) => o.endAt >= now), await loadRsvps(), house).slice(0, 5);
  const [changes, gameReqs, myEvents] = await Promise.all([
    db.select().from(schema.stayChangeRequests).where(eq(schema.stayChangeRequests.status, "pending")),
    db.select().from(schema.gameRequests),
    db.select().from(schema.events),
  ]);
  const mineIds = new Set(cards.map((c) => c.id));
  const pending = {
    stays: cards.filter((c) => c.bucket === "pending").map((c) => ({ id: c.id, arriveAt: c.arriveAt, departAt: c.departAt })),
    changes: changes.filter((c) => mineIds.has(c.stayId)).map((c) => ({ id: c.id, stayId: c.stayId, cancel: c.proposedCancel })),
    games: gameReqs.filter((g) => g.requestedById === viewer.id && g.status === "pending").length,
    events: myEvents.filter((e) => e.proposedById === viewer.id && e.status === "proposed").map((e) => ({ id: e.id, title: e.title })),
  };
  const unread = (await db.select({ readAt: schema.notifications.readAt }).from(schema.notifications).where(eq(schema.notifications.userId, viewer.id))).filter((n) => !n.readAt).length;
  return {
    tz,
    houseName: house.settings.houseName,
    nextStay: next ?? null,
    countdown: next ? countdownDays(next.arriveAt, now) : null,
    here: !!next && next.arriveAt <= now,
    pending,
    inTown,
    events,
    unread,
    polls: await loadOpenPolls(viewer, now),
  };
}

/* ---------------- notifications ---------------- */

export async function loadNotifications(viewer: Viewer) {
  const db = await getDb();
  return db.select().from(schema.notifications).where(eq(schema.notifications.userId, viewer.id)).orderBy(desc(schema.notifications.createdAt), desc(schema.notifications.id)).limit(100);
}

/* ---------------- profile ---------------- */

export async function loadProfile(viewer: Viewer) {
  const house = await loadHouse();
  let me = house.userById.get(viewer.id);
  if (!me) return null;
  if (!me.calendarToken) {
    const db = await getDb();
    const { newToken } = await import("./data");
    const [row] = await db.update(schema.users).set({ calendarToken: newToken() }).where(eq(schema.users.id, viewer.id)).returning();
    me = row ?? me;
  }
  return {
    user: { name: me.name, email: me.email, phone: me.phone, hasDog: me.hasDog, dogNotes: me.dogNotes, petAllergy: me.petAllergy, dietaryNotes: me.dietaryNotes, preferredRoomId: me.preferredRoomId, notifyPrefs: me.notifyPrefs ?? {}, calendarToken: me.calendarToken, calendarIncludePublicEvents: me.calendarIncludePublicEvents },
    partner: me.partnerUserId ? (house.userById.get(me.partnerUserId)?.name ?? null) : null,
    rooms: house.rooms.filter((r) => r.kind === "house" && r.active).map((r) => ({ id: r.id, name: r.name })),
  };
}
