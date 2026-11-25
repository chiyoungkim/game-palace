import { DETAILS_GRACE_MS } from "./room-access";
import { hasGuest, type StayGuestRow } from "./stay-guests";

export type GuideVisibility = "everyone_signed_in" | "staying_guests" | "admins_only";

export interface GuideViewer {
  id: number;
  role: "admin" | "visitor";
}
export interface GuideStay {
  roomId: number | null;
  guestId: number;
  partnerGuestId: number | null;
  guests?: StayGuestRow[];
  status: string;
  departAt: Date;
}

/** Every audience a piece of "knowledge" (guide section, note) can be shared with. */
export const ALL_VISIBILITIES: GuideVisibility[] = ["everyone_signed_in", "staying_guests", "admins_only"];

/** True when this person has an APPROVED stay in a HOUSE room (not an external place) from approval until 1 day after departure. */
export function isStayingNow(viewerId: number, stays: GuideStay[], houseRoomIds: Set<number>, now: Date): boolean {
  return stays.some(
    (s) =>
      s.status === "approved" &&
      s.roomId != null &&
      houseRoomIds.has(s.roomId) &&
      hasGuest(s, viewerId) &&
      now.getTime() <= s.departAt.getTime() + DETAILS_GRACE_MS,
  );
}

/**
 * THE rule for who may read shared knowledge, used by house-guide sections, brain notes, the assistant and the "From the hosts" search.
 * Admins see everything. A visitor sees everyone_signed_in, plus staying_guests while staying (isStayingNow). admins_only is never visible to a visitor.
 */
export function allowedVisibilities(viewer: GuideViewer | null, stays: GuideStay[], houseRoomIds: Set<number>, now: Date): GuideVisibility[] {
  if (!viewer) return [];
  if (viewer.role === "admin") return [...ALL_VISIBILITIES];
  return isStayingNow(viewer.id, stays, houseRoomIds, now) ? ["everyone_signed_in", "staying_guests"] : ["everyone_signed_in"];
}

/**
 * House-guide section visibility. "staying_guests" reuses the room-details window: an APPROVED stay in a HOUSE room
 * (not an external place) from approval until 1 day after departure.
 */
export function canSeeGuideSection(viewer: GuideViewer | null, section: { visibility: GuideVisibility }, stays: GuideStay[], houseRoomIds: Set<number>, now: Date): boolean {
  return allowedVisibilities(viewer, stays, houseRoomIds, now).includes(section.visibility);
}
