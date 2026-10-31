import { describe, expect, it } from "vitest";
import {
  addMonthsClamped, describeSchedule, dueDaysWithin, fixedOccurrences, guestConflict, nextDue, nthWeekday, suggestGuestFreeDay,
  type ChoreLike, type CompletionLike,
} from "@/lib/chores";

const TZ = "America/New_York";
const base: ChoreLike = {
  scheduleType: "fixed", recurrence: "weekly", weekdays: [6], intervalCount: null, intervalUnit: null, dayOfMonth: null, weekOfMonth: null,
  monthOfYear: null, startDate: null, dueDate: null, activeMonths: [], active: true, snoozedUntil: null, createdAt: new Date("2026-01-01T12:00:00Z"),
};
const chore = (o: Partial<ChoreLike>): ChoreLike => ({ ...base, ...o });
const done = (iso: string, o: Partial<CompletionLike> = {}): CompletionLike => ({ doneAt: new Date(iso), ...o });
// Wed 2026-11-04 noon NY
const now = new Date("2026-11-04T17:00:00Z");

describe("fixed schedules", () => {
  it("weekly: next Saturday when nothing is missed", () => {
    const r = nextDue(chore({}), [done("2026-10-31T15:00:00Z")], now, TZ);
    expect(r).toMatchObject({ dueDay: "2026-11-07", state: "upcoming" });
  });
  it("overdue when the last scheduled day was not completed; only the most recent missed one counts (no pile-up)", () => {
    const r = nextDue(chore({}), [done("2026-10-10T15:00:00Z")], now, TZ);
    expect(r).toMatchObject({ dueDay: "2026-10-31", state: "overdue", overdueDays: 4 });
  });
  it("due today", () => {
    expect(nextDue(chore({ weekdays: [3] }), [done("2026-10-28T15:00:00Z")], now, TZ)).toMatchObject({ dueDay: "2026-11-04", state: "today" });
  });
  it("completing early (forDate) satisfies the upcoming occurrence", () => {
    const r = nextDue(chore({}), [done("2026-11-04T15:00:00Z", { forDate: "2026-11-07" })], now, TZ);
    expect(r.dueDay).toBe("2026-11-14");
  });
  it("skipping counts as handled", () => {
    const r = nextDue(chore({}), [done("2026-11-02T15:00:00Z", { skipped: true, forDate: "2026-10-31" })], now, TZ);
    expect(r.dueDay).toBe("2026-11-07");
  });
  it("a never-done chore is not overdue for days before it was created", () => {
    const r = nextDue(chore({ createdAt: new Date("2026-11-03T12:00:00Z") }), [], now, TZ);
    expect(r).toMatchObject({ dueDay: "2026-11-07", state: "upcoming" });
  });
  it("is DST-proof: the Saturday after fall-back stays a Saturday", () => {
    const occ = fixedOccurrences(chore({}), "2026-10-30", "2026-11-14");
    expect(occ).toEqual(["2026-10-31", "2026-11-07", "2026-11-14"]);
    // 11pm Saturday EDT (= 03:00Z Sunday) still counts as Saturday locally
    const r = nextDue(chore({}), [done("2026-11-01T03:30:00Z")], new Date("2026-11-05T17:00:00Z"), TZ);
    expect(r.dueDay).toBe("2026-11-07");
  });
  it("spring-forward day keeps weekly occurrence on the right date", () => {
    expect(fixedOccurrences(chore({ weekdays: [0] }), "2026-03-01", "2026-03-15")).toEqual(["2026-03-01", "2026-03-08", "2026-03-15"]);
  });
  it("daily and multi-weekday", () => {
    expect(fixedOccurrences(chore({ recurrence: "daily" }), "2026-11-01", "2026-11-03")).toHaveLength(3);
    expect(fixedOccurrences(chore({ weekdays: [1, 4] }), "2026-11-02", "2026-11-09")).toEqual(["2026-11-02", "2026-11-05", "2026-11-09"]);
  });
  it("every N weeks anchored on the start date", () => {
    const c = chore({ recurrence: "every_n_weeks", intervalCount: 3, startDate: "2026-11-02", weekdays: [] });
    expect(fixedOccurrences(c, "2026-11-01", "2027-01-01")).toEqual(["2026-11-02", "2026-11-23", "2026-12-14"]);
  });
  it("monthly by date clamps the 31st to month end", () => {
    const c = chore({ recurrence: "monthly_by_date", dayOfMonth: 31, weekdays: [] });
    expect(fixedOccurrences(c, "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(fixedOccurrences(c, "2028-02-01", "2028-02-29")).toEqual(["2028-02-29"]);
  });
  it("monthly by weekday incl. last weekday", () => {
    expect(fixedOccurrences(chore({ recurrence: "monthly_by_weekday", weekdays: [6], weekOfMonth: 2 }), "2026-11-01", "2027-01-31")).toEqual(["2026-11-14", "2026-12-12", "2027-01-09"]);
    expect(fixedOccurrences(chore({ recurrence: "monthly_by_weekday", weekdays: [5], weekOfMonth: 5 }), "2026-11-01", "2026-12-31")).toEqual(["2026-11-27", "2026-12-25"]);
    expect(nthWeekday(2026, 2, 0, 5)).toBe("2026-02-22");
  });
  it("every N months from the anchor never drifts after clamping", () => {
    const c = chore({ recurrence: "every_n_months", intervalCount: 1, startDate: "2026-01-31", weekdays: [] });
    expect(fixedOccurrences(c, "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    const q = chore({ recurrence: "every_n_months", intervalCount: 3, startDate: "2026-01-15", weekdays: [] });
    expect(fixedOccurrences(q, "2026-01-01", "2026-12-31")).toEqual(["2026-01-15", "2026-04-15", "2026-07-15", "2026-10-15"]);
  });
  it("yearly, including Feb 29 in a non-leap year", () => {
    expect(fixedOccurrences(chore({ recurrence: "yearly", monthOfYear: 2, dayOfMonth: 29, weekdays: [] }), "2027-01-01", "2028-12-31")).toEqual(["2027-02-28", "2028-02-29"]);
  });
  it("seasonal windows skip occurrences outside active months", () => {
    const c = chore({ recurrence: "monthly_by_date", dayOfMonth: 1, weekdays: [], activeMonths: [4, 5, 6, 7, 8, 9] });
    expect(fixedOccurrences(c, "2026-01-01", "2026-12-31").map((d) => d.slice(5, 7))).toEqual(["04", "05", "06", "07", "08", "09"]);
    // in winter the next due day is April 1
    expect(nextDue({ ...c, createdAt: new Date("2026-11-01T12:00:00Z") }, [], new Date("2026-12-15T17:00:00Z"), TZ).dueDay).toBe("2027-04-01");
  });
});

describe("after completion", () => {
  const c = chore({ scheduleType: "after_completion", recurrence: null, weekdays: [], intervalCount: 90, intervalUnit: "days" });
  it("never done = due now", () => expect(nextDue(c, [], now, TZ)).toMatchObject({ dueDay: "2026-11-04", state: "today" }));
  it("last done + interval", () => expect(nextDue(c, [done("2026-10-01T15:00:00Z")], now, TZ).dueDay).toBe("2026-12-30"));
  it("uses the most recent completion; skips are ignored", () => {
    expect(nextDue(c, [done("2026-06-01T15:00:00Z"), done("2026-10-01T15:00:00Z")], now, TZ).dueDay).toBe("2026-12-30");
  });
  it("months interval clamps at month end", () => {
    const m = chore({ scheduleType: "after_completion", recurrence: null, weekdays: [], intervalCount: 1, intervalUnit: "months" });
    expect(nextDue(m, [done("2026-01-31T15:00:00Z")], new Date("2026-02-10T17:00:00Z"), TZ).dueDay).toBe("2026-02-28");
    expect(addMonthsClamped("2026-11-30", 3)).toBe("2027-02-28");
  });
  it("overdue when interval has passed", () => {
    expect(nextDue(c, [done("2026-06-01T15:00:00Z")], now, TZ)).toMatchObject({ dueDay: "2026-08-30", state: "overdue" });
  });
  it("seasonal: filter change pushed to the start of the next active month", () => {
    const s = chore({ scheduleType: "after_completion", recurrence: null, weekdays: [], intervalCount: 2, intervalUnit: "weeks", activeMonths: [5, 6, 7, 8, 9] });
    expect(nextDue(s, [done("2026-09-25T15:00:00Z")], new Date("2026-10-01T17:00:00Z"), TZ).dueDay).toBe("2027-05-01");
  });
});

describe("one-off, inactive, snooze", () => {
  it("one-off is due on its date until done", () => {
    const c = chore({ scheduleType: "one_off", recurrence: null, weekdays: [], dueDate: "2026-11-10" });
    expect(nextDue(c, [], now, TZ)).toMatchObject({ dueDay: "2026-11-10", state: "upcoming" });
    expect(nextDue(c, [done("2026-11-04T15:00:00Z")], now, TZ)).toMatchObject({ dueDay: null, state: "done" });
    expect(nextDue({ ...c, dueDate: "2026-11-01" }, [], now, TZ)).toMatchObject({ state: "overdue", overdueDays: 3 });
  });
  it("inactive chores are never due", () => expect(nextDue(chore({ active: false }), [], now, TZ).state).toBe("inactive"));
  it("snoozed chores report the later of the due day and the snooze day", () => {
    const r = nextDue(chore({ snoozedUntil: new Date("2026-11-12T05:00:00Z") }), [done("2026-10-10T15:00:00Z")], now, TZ);
    expect(r).toMatchObject({ state: "snoozed", dueDay: "2026-11-12" });
    expect(nextDue(chore({ snoozedUntil: new Date("2026-11-01T05:00:00Z") }), [done("2026-10-31T15:00:00Z")], now, TZ).state).toBe("upcoming");
  });
});

describe("guests", () => {
  const stay = (a: string, d: string) => ({ arriveAt: new Date(a), departAt: new Date(d) });
  const stays = [stay("2026-11-06T20:00:00Z", "2026-11-09T16:00:00Z"), stay("2026-11-10T20:00:00Z", "2026-11-11T16:00:00Z")];
  it("flags a conflict and suggests the next guest-free day", () => {
    const c = { avoidWhenGuests: true, activeMonths: [] };
    expect(guestConflict(c, "2026-11-07", stays, TZ)).toEqual({ conflict: true, suggestedDay: "2026-11-12" });
    expect(guestConflict(c, "2026-11-05", stays, TZ)).toEqual({ conflict: false, suggestedDay: null });
    expect(guestConflict({ ...c, avoidWhenGuests: false }, "2026-11-07", stays, TZ).conflict).toBe(false);
  });
  it("returns null when no free day within 60 days", () => {
    expect(suggestGuestFreeDay("2026-11-07", [stay("2026-11-01T00:00:00Z", "2027-02-01T00:00:00Z")], TZ, 60)).toBeNull();
  });
});

describe("dueDaysWithin and describeSchedule", () => {
  it("lists weekly occurrences in the horizon, with today standing in for an overdue one", () => {
    const days = dueDaysWithin(chore({}), [done("2026-10-10T15:00:00Z")], now, TZ, 20);
    expect(days).toEqual(["2026-11-04", "2026-11-07", "2026-11-14", "2026-11-21"]);
  });
  it("one entry for after-completion chores", () => {
    const c = chore({ scheduleType: "after_completion", recurrence: null, weekdays: [], intervalCount: 10, intervalUnit: "days" });
    expect(dueDaysWithin(c, [done("2026-11-01T15:00:00Z")], now, TZ, 60)).toEqual(["2026-11-11"]);
  });
  it("describes schedules in plain English", () => {
    expect(describeSchedule(chore({ weekdays: [6] }))).toBe("Every Saturday");
    expect(describeSchedule(chore({ weekdays: [1, 4] }))).toBe("Every Monday and Thursday");
    expect(describeSchedule(chore({ scheduleType: "after_completion", recurrence: null, weekdays: [], intervalCount: 90, intervalUnit: "days" }))).toBe("Every 90 days after last done");
    expect(describeSchedule(chore({ recurrence: "monthly_by_weekday", weekdays: [6], weekOfMonth: 2 }))).toBe("Monthly on the 2nd Saturday");
    expect(describeSchedule(chore({ recurrence: "monthly_by_weekday", weekdays: [5], weekOfMonth: 5 }))).toBe("Monthly on the last Friday");
    expect(describeSchedule(chore({ recurrence: "yearly", monthOfYear: 10, dayOfMonth: 15, weekdays: [], activeMonths: [] }))).toBe("Every year on October 15");
    expect(describeSchedule(chore({ recurrence: "daily", weekdays: [], activeMonths: [5, 6, 7, 8, 9] }))).toBe("Every day, May–Sep only");
  });
});
