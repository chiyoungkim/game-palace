import { describe, expect, it } from "vitest";
import { describeRecurrence, endDateBefore, expandOccurrences, nextOccurrence, type OverrideLike, type SeriesLike } from "@/lib/recurrence";
import { fmt, parseLocalInput } from "@/lib/time";

const tz = "America/New_York";
const L = (s: string) => parseLocalInput(s, tz);
const series = (over: Partial<SeriesLike> = {}): SeriesLike => ({
  id: 1,
  title: "Game night",
  startAt: L("2026-10-30T19:00"), // a Friday
  endAt: L("2026-10-30T23:00"),
  recurrence: "weekly",
  ...over,
});
const range = (from: string, to: string) => ({ from: L(from), to: L(to) });
const localStarts = (occ: { startAt: Date }[]) => occ.map((o) => fmt(o.startAt, tz, "yyyy-MM-dd HH:mm"));

describe("expandOccurrences", () => {
  it("none: a single occurrence, in range or not", () => {
    const s = series({ recurrence: "none" });
    expect(expandOccurrences(s, [], range("2026-10-01T00:00", "2026-12-01T00:00"), tz)).toHaveLength(1);
    expect(expandOccurrences(s, [], range("2026-11-01T00:00", "2026-12-01T00:00"), tz)).toHaveLength(0);
    expect(expandOccurrences(s, [], range("2026-10-30T22:00", "2026-11-01T00:00"), tz)).toHaveLength(1); // overlaps the end
  });

  it("weekly keeps 7pm local across the November DST change", () => {
    const occ = expandOccurrences(series(), [], range("2026-10-25T00:00", "2026-11-16T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2026-10-30 19:00", "2026-11-06 19:00", "2026-11-13 19:00"]);
    const utcHours = occ.map((o) => o.startAt.getUTCHours());
    expect(utcHours).toEqual([23, 0, 0]); // 7pm EDT = 23:00Z, 7pm EST = 00:00Z next day
    expect(occ[0].endAt.getUTCHours()).toBe(3);
    expect(fmt(occ[1].endAt, tz, "HH:mm")).toBe("23:00");
  });

  it("weekly keeps wall-clock time across the March DST change too", () => {
    const occ = expandOccurrences(series({ startAt: L("2027-03-05T19:00"), endAt: L("2027-03-05T23:00") }), [], range("2027-03-01T00:00", "2027-03-25T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2027-03-05 19:00", "2027-03-12 19:00", "2027-03-19 19:00"]);
  });

  it("every_2_weeks", () => {
    const occ = expandOccurrences(series({ recurrence: "every_2_weeks" }), [], range("2026-10-01T00:00", "2026-12-01T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2026-10-30 19:00", "2026-11-13 19:00", "2026-11-27 19:00"]);
  });

  it("monthly_by_weekday: 2nd Saturday, and the 5th weekday skips months without one", () => {
    const second = series({ recurrence: "monthly_by_weekday", startAt: L("2026-11-14T18:00"), endAt: L("2026-11-14T22:00") });
    expect(localStarts(expandOccurrences(second, [], range("2026-11-01T00:00", "2027-02-01T00:00"), tz))).toEqual(["2026-11-14 18:00", "2026-12-12 18:00", "2027-01-09 18:00"]);
    // 5th Friday: Oct 30 2026. Months with a 5th Friday after: Jan 2027 (29th), Apr 2027 (30th), Jul 2027 (30th)
    const fifth = series({ recurrence: "monthly_by_weekday" });
    const occ = expandOccurrences(fifth, [], range("2026-10-01T00:00", "2027-08-01T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2026-10-30 19:00", "2027-01-29 19:00", "2027-04-30 19:00", "2027-07-30 19:00"]);
  });

  it("monthly_by_date: 31st skips short months", () => {
    const s = series({ recurrence: "monthly_by_date", startAt: L("2026-10-31T12:00"), endAt: L("2026-10-31T14:00") });
    const occ = expandOccurrences(s, [], range("2026-10-01T00:00", "2027-03-01T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2026-10-31 12:00", "2026-12-31 12:00", "2027-01-31 12:00"]);
  });

  it("ends on a date (inclusive)", () => {
    const occ = expandOccurrences(series({ recurrenceEndsOn: "2026-11-13" }), [], range("2026-10-01T00:00", "2027-01-01T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2026-10-30 19:00", "2026-11-06 19:00", "2026-11-13 19:00"]);
  });

  it("ends after N occurrences, counted from the series start even when the range starts later", () => {
    const s = series({ recurrenceCount: 4 });
    expect(expandOccurrences(s, [], range("2026-10-01T00:00", "2027-06-01T00:00"), tz)).toHaveLength(4);
    expect(localStarts(expandOccurrences(s, [], range("2026-11-10T00:00", "2027-06-01T00:00"), tz))).toEqual(["2026-11-13 19:00", "2026-11-20 19:00"]);
    // skipped months don't count towards N
    const m = series({ recurrence: "monthly_by_date", startAt: L("2026-10-31T12:00"), endAt: L("2026-10-31T14:00"), recurrenceCount: 3 });
    expect(localStarts(expandOccurrences(m, [], range("2026-10-01T00:00", "2028-01-01T00:00"), tz))).toEqual(["2026-10-31 12:00", "2026-12-31 12:00", "2027-01-31 12:00"]);
  });

  it("cancelled overrides remove an occurrence (but still count towards N) unless includeCancelled", () => {
    const ov: OverrideLike[] = [{ originalStart: L("2026-11-06T19:00"), status: "cancelled" }];
    const s = series({ recurrenceCount: 3 });
    const r = range("2026-10-01T00:00", "2027-01-01T00:00");
    expect(localStarts(expandOccurrences(s, ov, r, tz))).toEqual(["2026-10-30 19:00", "2026-11-13 19:00"]);
    const all = expandOccurrences(s, ov, r, tz, { includeCancelled: true });
    expect(all.map((o) => o.status)).toEqual(["scheduled", "cancelled", "scheduled"]);
  });

  it("modified overrides replace time/title/headcount but keep the original identity", () => {
    const orig = L("2026-11-06T19:00");
    const ov: OverrideLike[] = [{ originalStart: orig, status: "modified", startAt: L("2026-11-06T20:00"), endAt: L("2026-11-07T00:00"), title: "Special night", expectedHeadcount: 9 }];
    const occ = expandOccurrences(series(), ov, range("2026-11-01T00:00", "2026-11-10T00:00"), tz);
    expect(occ).toHaveLength(1);
    expect(occ[0]).toMatchObject({ title: "Special night", expectedHeadcount: 9, status: "modified" });
    expect(fmt(occ[0].startAt, tz, "HH:mm")).toBe("20:00");
    expect(occ[0].originalStart.getTime()).toBe(orig.getTime());
  });

  it("an occurrence moved INTO the range is found via its original slot", () => {
    const ov: OverrideLike[] = [{ originalStart: L("2026-11-06T19:00"), status: "modified", startAt: L("2026-11-20T19:00"), endAt: L("2026-11-20T23:00") }];
    const occ = expandOccurrences(series(), ov, range("2026-11-19T00:00", "2026-11-21T00:00"), tz);
    expect(localStarts(occ)).toEqual(["2026-11-20 19:00", "2026-11-20 19:00"]); // the moved one + the regular Nov 20
  });

  it("preserves wall-clock duration for events that cross midnight", () => {
    const s = series({ endAt: L("2026-10-31T01:00") });
    const occ = expandOccurrences(s, [], range("2026-10-30T00:00", "2026-11-09T00:00"), tz);
    expect(occ.map((o) => fmt(o.endAt, tz, "yyyy-MM-dd HH:mm"))).toEqual(["2026-10-31 01:00", "2026-11-07 01:00"]);
  });

  it("nextOccurrence skips cancelled ones; endDateBefore keeps earlier occurrences", () => {
    const ov: OverrideLike[] = [{ originalStart: L("2026-11-06T19:00"), status: "cancelled" }];
    const next = nextOccurrence(series(), ov, L("2026-10-31T00:00"), tz)!;
    expect(fmt(next.startAt, tz, "yyyy-MM-dd")).toBe("2026-11-13");
    expect(endDateBefore(next, tz)).toBe("2026-11-12");
    const after = expandOccurrences(series({ recurrenceEndsOn: endDateBefore(next, tz) }), ov, range("2026-10-01T00:00", "2027-01-01T00:00"), tz);
    expect(localStarts(after)).toEqual(["2026-10-30 19:00"]);
  });
});

describe("describeRecurrence", () => {
  const now = L("2026-10-30T12:00");
  const base = { startAt: L("2026-10-30T19:00"), endAt: L("2026-10-30T23:00"), recurrenceEndsOn: null, recurrenceCount: null };
  it("summarises each kind", () => {
    expect(describeRecurrence({ ...base, recurrence: "none" }, tz, now)).toBe("Fri, Oct 30, 7:00–11:00 PM");
    expect(describeRecurrence({ ...base, recurrence: "weekly" }, tz, now)).toBe("Every Friday, 7:00–11:00 PM");
    expect(describeRecurrence({ ...base, recurrence: "every_2_weeks", recurrenceEndsOn: "2027-03-01" }, tz, now)).toBe("Every other Friday, 7:00–11:00 PM, until Mar 1");
    expect(describeRecurrence({ ...base, startAt: L("2026-11-14T10:00"), endAt: L("2026-11-14T14:00"), recurrence: "monthly_by_weekday" }, tz, now)).toBe("Monthly on the 2nd Saturday, 10:00 AM–2:00 PM");
    expect(describeRecurrence({ ...base, recurrence: "monthly_by_date", recurrenceCount: 6 }, tz, now)).toBe("Monthly on the 30th, 7:00–11:00 PM, 6 times");
    expect(describeRecurrence({ ...base, startAt: L("2026-11-21T11:00"), endAt: L("2026-11-21T13:00"), recurrence: "monthly_by_date" }, tz, now)).toBe("Monthly on the 21st, 11:00 AM–1:00 PM");
    expect(describeRecurrence({ ...base, recurrence: "weekly", recurrenceEndsOn: "2028-01-05" }, tz, now)).toContain("until Jan 5, 2028");
  });
});
