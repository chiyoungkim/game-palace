import { describe, expect, it } from "vitest";
import { buildVisitorView } from "@/lib/visitor";
import { parseLocalInput } from "@/lib/time";

const tz = "America/New_York";
const L = (s: string) => parseLocalInput(s, tz);

describe("visitor view never leaks admin data", () => {
  const view = buildVisitorView({
    tz,
    events: [
      { id: 1, title: "Public game night", kind: "game_night", startAt: L("2026-11-10T19:00"), endAt: L("2026-11-10T23:00"), status: "confirmed", visibility: "public" },
      { id: 2, title: "SECRET-EVENT surprise party", kind: "party", startAt: L("2026-11-11T19:00"), endAt: L("2026-11-11T23:00"), status: "confirmed", visibility: "private" },
      { id: 3, title: "PROPOSED-EVENT idea", kind: "party", startAt: L("2026-11-12T19:00"), endAt: L("2026-11-12T23:00"), status: "proposed", visibility: "public" },
    ],
    stays: [
      { id: 1, status: "approved", visibility: "public", arriveAt: L("2026-11-10T14:00"), departAt: L("2026-11-12T11:00"), guestName: "Alex Rivera" },
      { id: 2, status: "approved", visibility: "private", arriveAt: L("2026-11-10T14:00"), departAt: L("2026-11-12T11:00"), guestName: "PRIVATE-GUEST Morgan" },
      { id: 3, status: "requested", visibility: "public", arriveAt: L("2026-11-10T14:00"), departAt: L("2026-11-12T11:00"), guestName: "REQUESTED-GUEST Riley" },
    ],
    availability: [{ id: 1, kind: "away", startAt: L("2026-11-20T00:00"), endAt: L("2026-11-21T00:00"), note: "HOST-NOTE wedding venue visit" }],
    reservations: [{ id: 1, gameId: 1, gameName: "Wingspan", kind: "reserve", status: "approved", forDate: "2026-11-10" }],
    games: [
      {
        id: 1, name: "Wingspan", kind: "board", minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 3, tags: ["birds"],
        description: "Nice", imageUrl: null, available: true, bggId: 5,
        location: "SHELF-SECRET closet", conditionNotes: "CONDITION-SECRET dented", notes: "GAME-HOST-NOTE", email: "leak@example.com",
      },
    ],
  });
  const json = JSON.stringify(view);

  it("includes public information", () => {
    expect(json).toContain("Alex is here");
    expect(json).toContain("Public game night");
    expect(json).toContain("Hosts away");
    expect(view.poweredByBgg).toBe(true);
  });
  it("hides private stays, private/proposed events, requested stays", () => {
    for (const s of ["PRIVATE-GUEST", "Morgan", "SECRET-EVENT", "PROPOSED-EVENT", "REQUESTED-GUEST", "Riley"]) expect(json).not.toContain(s);
  });
  it("hides host notes, locations, condition notes, emails and surnames", () => {
    for (const s of ["HOST-NOTE", "SHELF-SECRET", "CONDITION-SECRET", "GAME-HOST-NOTE", "leak@example.com", "Rivera"]) expect(json).not.toContain(s);
  });
  it("contains no links into admin pages", () => {
    expect(json).not.toContain("/stays/");
    expect(json).not.toContain("/library");
    expect(json).not.toContain("href");
  });
});
