import { describe, expect, it } from "vitest";
import { canSeeRoomDetails, type DetailsRoom, type DetailsStay } from "@/lib/room-access";

const H = 3600_000;
const depart = new Date("2026-11-10T16:00:00Z");
const arrive = new Date("2026-11-08T16:00:00Z");
const room = (v: DetailsRoom["detailsVisibility"]): DetailsRoom => ({ id: 5, detailsVisibility: v });
const stay = (o: Partial<DetailsStay> = {}): DetailsStay => ({ roomId: 5, guestId: 2, partnerGuestId: null, status: "approved", departAt: depart, ...o });
const admin = { id: 1, role: "admin" as const };
const vic = { id: 2, role: "visitor" as const };
const other = { id: 3, role: "visitor" as const };
const at = (ms: number) => new Date(depart.getTime() + ms);

describe("canSeeRoomDetails", () => {
  it("admins always see; signed-out never", () => {
    for (const v of ["admins_only", "staying_guests", "everyone_signed_in"] as const) expect(canSeeRoomDetails(admin, room(v), [], [], arrive)).toBe(true);
    expect(canSeeRoomDetails(null, room("everyone_signed_in"), [stay()], [], arrive)).toBe(false);
  });
  it("admins_only hides from guests even with an approved stay", () => {
    expect(canSeeRoomDetails(vic, room("admins_only"), [stay()], [], arrive)).toBe(false);
  });
  it("everyone_signed_in shows to any signed-in visitor", () => {
    expect(canSeeRoomDetails(other, room("everyone_signed_in"), [], [], arrive)).toBe(true);
  });
  it("staying_guests: the guest sees it, others don't", () => {
    expect(canSeeRoomDetails(vic, room("staying_guests"), [stay()], [], arrive)).toBe(true);
    expect(canSeeRoomDetails(other, room("staying_guests"), [stay()], [], arrive)).toBe(false);
  });
  it("staying_guests time window: before approval, during, +23h, +25h", () => {
    const r = room("staying_guests");
    expect(canSeeRoomDetails(vic, r, [stay({ status: "requested" })], [], arrive)).toBe(false); // before approval
    expect(canSeeRoomDetails(vic, r, [stay()], [], arrive)).toBe(true); // from approval, even long before arrival
    expect(canSeeRoomDetails(vic, r, [stay()], [], new Date(depart.getTime() - H))).toBe(true);
    expect(canSeeRoomDetails(vic, r, [stay()], [], at(23 * H))).toBe(true);
    expect(canSeeRoomDetails(vic, r, [stay()], [], at(24 * H))).toBe(true); // exactly 1 day
    expect(canSeeRoomDetails(vic, r, [stay()], [], at(25 * H))).toBe(false);
  });
  it("partner guest gets access", () => {
    expect(canSeeRoomDetails(other, room("staying_guests"), [stay({ partnerGuestId: 3 })], [], arrive)).toBe(true);
  });
  it("declined, cancelled and requested stays grant nothing", () => {
    for (const status of ["declined", "cancelled", "requested"]) {
      expect(canSeeRoomDetails(vic, room("staying_guests"), [stay({ status })], [], arrive)).toBe(false);
    }
  });
  it("a stay in a different room grants nothing", () => {
    expect(canSeeRoomDetails(vic, room("staying_guests"), [stay({ roomId: 9 })], [], arrive)).toBe(false);
    expect(canSeeRoomDetails(vic, room("staying_guests"), [stay({ roomId: null })], [], arrive)).toBe(false);
  });
  it("explicit viewers always see, regardless of the setting or stays", () => {
    for (const v of ["admins_only", "staying_guests", "everyone_signed_in"] as const) {
      expect(canSeeRoomDetails(other, room(v), [], [{ roomId: 5, userId: 3 }], arrive)).toBe(true);
    }
    expect(canSeeRoomDetails(other, room("admins_only"), [], [{ roomId: 6, userId: 3 }], arrive)).toBe(false); // other room
  });
  it("cancelling the stay removes access", () => {
    const r = room("staying_guests");
    expect(canSeeRoomDetails(vic, r, [stay()], [], arrive)).toBe(true);
    expect(canSeeRoomDetails(vic, r, [stay({ status: "cancelled" })], [], arrive)).toBe(false);
  });
});
