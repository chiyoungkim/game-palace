import { hasGuest, type StayGuestRow } from "./stay-guests";
/**
 * Who may see a room's private details (address, host contact, listing link; later also door code / Wi-Fi).
 * ONE pure function, used everywhere details could appear. Never send details to a client unless it returns true.
 */
export type DetailsVisibility = "admins_only" | "staying_guests" | "everyone_signed_in";

export interface DetailsViewer {
  id: number;
  role: "admin" | "visitor";
}
export interface DetailsRoom {
  id: number;
  detailsVisibility: DetailsVisibility;
}
export interface DetailsStay {
  roomId: number | null;
  guestId: number;
  partnerGuestId: number | null;
  guests?: StayGuestRow[];
  status: string;
  departAt: Date;
}

/** Guests keep access this long after they depart (so they can still find things on the way out). */
export const DETAILS_GRACE_MS = 24 * 3600_000;

/** Does this person have an approved stay in the room, from approval until 1 day after departure? */
export function isStayingThere(viewerId: number, roomId: number, stays: DetailsStay[], now: Date): boolean {
  return stays.some(
    (s) =>
      s.roomId === roomId &&
      s.status === "approved" && // requested, declined and cancelled stays grant nothing
      hasGuest(s, viewerId) &&
      now.getTime() <= s.departAt.getTime() + DETAILS_GRACE_MS,
  );
}

export function canSeeRoomDetails(
  viewer: DetailsViewer | null,
  room: DetailsRoom,
  stays: DetailsStay[],
  viewers: { roomId: number; userId: number }[],
  now: Date,
): boolean {
  if (!viewer) return false;
  if (viewer.role === "admin") return true;
  if (viewers.some((v) => v.roomId === room.id && v.userId === viewer.id)) return true; // "Also show to"
  switch (room.detailsVisibility) {
    case "everyone_signed_in":
      return true;
    case "staying_guests":
      return isStayingThere(viewer.id, room.id, stays, now);
    default:
      return false;
  }
}

export const VISIBILITY_LABEL: Record<DetailsVisibility, string> = {
  admins_only: "only admins",
  staying_guests: "people staying there",
  everyone_signed_in: "everyone signed in",
};
