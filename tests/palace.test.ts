import { describe, expect, it } from "vitest";
import { buildPalaceItems, daysCovered } from "@/lib/palace";
import { dayStarts, parseLocalInput, positionInDays, toInputValue, startOfDayTz } from "@/lib/time";

const tz = "America/New_York";
const L = (s: string) => parseLocalInput(s, tz);

describe("palace calendar", () => {
  const base = { tz, events: [], stays: [], availability: [], reservations: [] };
  it("shows public approved stays only; never private, requested or cancelled", () => {
    const mk = (id: number, status: string, visibility: string) => ({
      id, status, visibility, arriveAt: L("2026-11-10T14:00"), departAt: L("2026-11-12T11:00"), guestName: "Alex Kim",
    });
    const items = buildPalaceItems({
      ...base,
      stays: [mk(1, "approved", "public"), mk(2, "approved", "private"), mk(3, "requested", "public"), mk(4, "cancelled", "public")],
    });
    const all = Object.values(items).flat();
    expect(new Set(all.map((i) => i.key.split("-")[1]))).toEqual(new Set(["1"]));
    expect(items["2026-11-10"][0]).toMatchObject({ label: "Alex · room TBD", detail: "arrives" });
    expect(items["2026-11-11"][0]).toMatchObject({ label: "Alex · room TBD", detail: "is here" });
    expect(items["2026-11-12"][0]).toMatchObject({ label: "Alex · room TBD", detail: "leaves" });
  });
  it("labels each stay with its location and place (house vs external)", () => {
    const stay = (id: number, guestName: string, location: string | null, place: "house" | "external") => ({
      id, status: "approved", visibility: "public", arriveAt: L("2026-11-10T14:00"), departAt: L("2026-11-12T11:00"), guestName, location, place,
    });
    const items = buildPalaceItems({ ...base, stays: [stay(1, "Alex Kim", "Library Loft", "house"), stay(2, "Sam Okafor", "Mia's place", "external"), stay(3, "Pat Q", null, "house")] });
    const day = items["2026-11-11"];
    expect(day.map((i) => i.label).sort()).toEqual(["Alex · Library Loft", "Pat · room TBD", "Sam · Mia's place"]);
    expect(day.find((i) => i.label.startsWith("Sam"))?.place).toBe("external");
    expect(day.find((i) => i.label.startsWith("Alex"))?.place).toBe("house");
  });
  it("couples use both first names", () => {
    const items = buildPalaceItems({
      ...base,
      stays: [{ id: 1, status: "approved", visibility: "public", arriveAt: L("2026-11-10T14:00"), departAt: L("2026-11-11T11:00"), guestName: "Alex Kim", partnerName: "Jordan Lee" }],
    });
    expect(items["2026-11-10"][0]).toMatchObject({ label: "Alex & Jordan · room TBD", detail: "arrive", people: 2 });
  });
  it("shows confirmed events (multi-day), hides proposed/cancelled/private", () => {
    const e = (id: number, status: string, visibility = "public") => ({
      id, title: "T" + id, kind: "game_night", startAt: L("2026-11-10T19:00"), endAt: L("2026-11-11T01:00"), status, visibility,
    });
    const items = buildPalaceItems({ ...base, events: [e(1, "confirmed"), e(2, "proposed"), e(3, "cancelled"), e(4, "confirmed", "private")] });
    expect(Object.keys(items).sort()).toEqual(["2026-11-10", "2026-11-11"]);
    expect(items["2026-11-10"]).toHaveLength(1);
  });
  it("shows away/not_hosting days and approved reservations only", () => {
    const items = buildPalaceItems({
      ...base,
      availability: [{ id: 1, kind: "away", startAt: L("2026-11-20T00:00"), endAt: L("2026-11-22T00:00") }],
      reservations: [
        { id: 1, gameId: 1, gameName: "Wingspan", kind: "reserve", status: "approved", forDate: "2026-11-15" },
        { id: 2, gameId: 1, gameName: "Catan", kind: "reserve", status: "pending", forDate: "2026-11-15" },
        { id: 3, gameId: 1, gameName: "Azul", kind: "suggest", status: "approved", forDate: "2026-11-15" },
      ],
    });
    expect(items["2026-11-20"][0].type).toBe("away");
    expect(items["2026-11-21"][0].type).toBe("away");
    expect(items["2026-11-22"]).toBeUndefined();
    expect(items["2026-11-15"].map((i) => i.label)).toEqual(["Wingspan reserved"]);
  });
  it("daysCovered treats end as exclusive", () => {
    expect(daysCovered(L("2026-11-10T10:00"), L("2026-11-11T00:00"), tz)).toEqual(["2026-11-10"]);
  });
});

describe("time helpers", () => {
  it("round-trips wall-clock input through UTC in New York", () => {
    const d = parseLocalInput("2026-07-04T09:30", tz);
    expect(d.toISOString()).toBe("2026-07-04T13:30:00.000Z");
    expect(toInputValue(d, tz)).toBe("2026-07-04T09:30");
    expect(parseLocalInput("2026-01-04T09:30", tz).toISOString()).toBe("2026-01-04T14:30:00.000Z");
  });
  it("handles DST day lengths in positionInDays", () => {
    const starts = dayStarts("2026-11-01", 3, tz); // fall back day is 25h
    expect(starts[1].getTime() - starts[0].getTime()).toBe(25 * 3600_000);
    expect(positionInDays(starts[1], starts)).toBeCloseTo(1);
    expect(positionInDays(new Date(starts[0].getTime() - 1000), starts)).toBe(0);
  });
  it("startOfDayTz", () => {
    expect(startOfDayTz(L("2026-11-10T15:00"), tz).toISOString()).toBe("2026-11-10T05:00:00.000Z");
  });
});
