import { DETAILS_GRACE_MS, canSeeRoomDetails, type DetailsRoom, type DetailsStay, type DetailsViewer } from "./room-access";
import { buildPalaceItems, type PalaceInput, type PalaceItem } from "./palace";

export interface VisitorGame {
  id: number;
  name: string;
  kind: "board" | "mtg_deck" | "video" | "other";
  minPlayers: number | null;
  maxPlayers: number | null;
  playTimeMinutes: number | null;
  complexity: number | null;
  tags: string[];
  description: string | null;
  imageUrl: string | null;
  available: boolean;
  parentGameId: number | null;
  isExpansion: boolean;
}

export interface VisitorView {
  items: Record<string, PalaceItem[]>;
  games: VisitorGame[];
  poweredByBgg: boolean;
}

interface GameRowLike extends Omit<VisitorGame, "parentGameId" | "isExpansion"> {
  parentGameId?: number | null;
  isExpansion?: boolean;
  bggId: number | null;
  [extra: string]: unknown;
}

/**
 * The ONLY shape of house data a visitor ever receives: a privacy-filtered calendar
 * (no private stays/events, first names only, no availability notes, no links into admin pages)
 * and the library shelf without locations, condition or host notes.
 */
export function buildVisitorView(input: Omit<PalaceInput, "hrefs"> & { games: GameRowLike[] }): VisitorView {
  const { games, ...rest } = input;
  const items = buildPalaceItems({
    ...rest,
    availability: rest.availability.map((a) => ({ id: a.id, kind: a.kind, startAt: a.startAt, endAt: a.endAt, note: null })),
    // The only links a visitor ever gets: read-only event pages under /welcome.
    hrefs: { event: (id, o) => (o ? `/welcome/events/${id}?o=${encodeURIComponent(o.toISOString())}` : `/welcome/events/${id}`) },
  });
  return {
    items,
    poweredByBgg: games.some((g) => g.bggId != null),
    games: games.map((g) => ({
      id: g.id,
      name: g.name,
      kind: g.kind,
      minPlayers: g.minPlayers,
      maxPlayers: g.maxPlayers,
      playTimeMinutes: g.playTimeMinutes,
      complexity: g.complexity,
      tags: g.tags,
      description: g.description,
      imageUrl: g.imageUrl,
      available: g.available,
      parentGameId: g.parentGameId ?? null,
      isExpansion: !!g.isExpansion,
    })),
  };
}

export interface VisitorEvent {
  title: string;
  kind: string;
  startAt: Date;
  endAt: Date;
  cancelled: boolean;
  recurring: boolean;
  games: string[];
}

/**
 * Read-only occurrence detail for visitors. Returns null (-> 404) for anything a visitor must not see:
 * private, proposed or cancelled events. Never includes description, headcount or notes.
 */
export function buildVisitorEvent(
  occ: { title: string; startAt: Date; endAt: Date; recurring: boolean; status: string; event: { kind: string; status: string; visibility: string } } | null,
  gameNames: string[],
): VisitorEvent | null {
  if (!occ || occ.event.visibility !== "public" || occ.event.status !== "confirmed" || occ.status === "cancelled") return null;
  return { title: occ.title, kind: occ.event.kind, startAt: occ.startAt, endAt: occ.endAt, cancelled: false, recurring: occ.recurring, games: gameNames };
}

export interface MyStay {
  id: number;
  status: "approved" | "requested";
  arriveAt: Date;
  departAt: Date;
  /** "Library Loft" (house room name), "Mia's place" (external public label) or "room TBD" */
  place: string;
  external: boolean;
  /** Present ONLY when canSeeRoomDetails() allowed it for this viewer; otherwise null. */
  details: { address: string | null; hostContact: string | null; link: string | null; mapsUrl: string | null } | null;
}

/**
 * The signed-in visitor's own upcoming/current stays. Private room details are included only when
 * canSeeRoomDetails() says so (approved stays only; requested stays never carry details).
 */
export function buildMyStays(
  viewer: DetailsViewer,
  stays: (DetailsStay & { id: number; arriveAt: Date })[],
  rooms: (DetailsRoom & { name: string; kind: "house" | "external"; locationLabel: string | null; address: string | null; hostContact: string | null; link: string | null })[],
  viewers: { roomId: number; userId: number }[],
  now: Date,
): MyStay[] {
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  return stays
    .filter((s) => (s.guestId === viewer.id || s.partnerGuestId === viewer.id) && (s.status === "approved" || s.status === "requested") && s.departAt.getTime() + DETAILS_GRACE_MS >= now.getTime())
    .sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime())
    .map((s) => {
      const room = s.roomId ? roomById.get(s.roomId) : undefined;
      const external = room?.kind === "external";
      const place = !room ? "room TBD" : external ? room.locationLabel?.trim() || room.name : room.name;
      const allowed = !!room && external && s.status === "approved" && canSeeRoomDetails(viewer, room, stays, viewers, now);
      const address = allowed ? room.address : null;
      return {
        id: s.id,
        status: s.status as "approved" | "requested",
        arriveAt: s.arriveAt,
        departAt: s.departAt,
        place,
        external,
        details: allowed
          ? { address, hostContact: room.hostContact, link: room.link, mapsUrl: address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null }
          : null,
      };
    });
}

export interface SharedPlace {
  roomId: number;
  label: string;
  details: { address: string | null; hostContact: string | null; link: string | null; mapsUrl: string | null };
  /** public approved stays only, first names */
  stays: { names: string; arriveAt: Date; departAt: Date }[];
}

/**
 * "Places shared with you": external rooms whose private details this viewer may see (explicit "Also show to",
 * everyone_signed_in, ...) but where they are not already shown through "Your stays". Only rooms with a current or
 * upcoming (next 60 days) approved PUBLIC stay are listed; private stays are never included.
 */
export function buildSharedPlaces(
  viewer: DetailsViewer,
  stays: (DetailsStay & { id: number; arriveAt: Date; visibility: string })[],
  rooms: (DetailsRoom & { name: string; kind: "house" | "external"; locationLabel: string | null; address: string | null; hostContact: string | null; link: string | null })[],
  viewers: { roomId: number; userId: number }[],
  userNames: Map<number, string>,
  now: Date,
): SharedPlace[] {
  const first = (id: number | null) => (id ? (userNames.get(id) ?? "Someone").trim().split(/\s+/)[0] : null);
  const horizon = now.getTime() + 60 * 86400_000;
  const out: SharedPlace[] = [];
  for (const room of rooms) {
    if (room.kind !== "external") continue;
    if (!canSeeRoomDetails(viewer, room, stays, viewers, now)) continue;
    const mine = stays.some(
      (s) => s.roomId === room.id && (s.guestId === viewer.id || s.partnerGuestId === viewer.id) && (s.status === "approved" || s.status === "requested") && s.departAt.getTime() + DETAILS_GRACE_MS >= now.getTime(),
    );
    if (mine) continue; // already in "Your stays"
    const there = stays
      .filter((s) => s.roomId === room.id && s.status === "approved" && s.visibility === "public" && s.departAt.getTime() >= now.getTime() && s.arriveAt.getTime() <= horizon)
      .sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime());
    if (there.length === 0) continue;
    out.push({
      roomId: room.id,
      label: room.locationLabel?.trim() || room.name,
      details: {
        address: room.address,
        hostContact: room.hostContact,
        link: room.link,
        mapsUrl: room.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(room.address)}` : null,
      },
      stays: there.map((s) => ({ names: [first(s.guestId), first(s.partnerGuestId)].filter(Boolean).join(" & "), arriveAt: s.arriveAt, departAt: s.departAt })),
    });
  }
  return out;
}
