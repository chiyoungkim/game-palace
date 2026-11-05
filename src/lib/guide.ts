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

/**
 * House-guide section visibility. "staying_guests" reuses the room-details window: an APPROVED stay in a HOUSE room
 * (not an external place) from approval until 1 day after departure.
 */
export function canSeeGuideSection(viewer: GuideViewer | null, section: { visibility: GuideVisibility }, stays: GuideStay[], houseRoomIds: Set<number>, now: Date): boolean {
  if (!viewer) return false;
  if (viewer.role === "admin") return true;
  switch (section.visibility) {
    case "everyone_signed_in":
      return true;
    case "staying_guests":
      return stays.some(
        (s) =>
          s.status === "approved" &&
          s.roomId != null &&
          houseRoomIds.has(s.roomId) &&
          hasGuest(s, viewer.id) &&
          now.getTime() <= s.departAt.getTime() + DETAILS_GRACE_MS,
      );
    default:
      return false;
  }
}
