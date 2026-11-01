import { describe, expect, it } from "vitest";
import { itemsPerSpace, linesToItems, normalizeChecklist, withRoomItems, coveredRoomIds } from "@/lib/chore-checklist";
import { guessSpaceType, mergeChecklist, parseChoreText, parseCsv, parseFrequency, planImport, scheduleText, splitTasks, type KnownChore, type KnownSpace } from "@/lib/chore-import";

const f = (s: string) => parseFrequency(s)!;

describe("parseFrequency", () => {
  it("daily and weekly forms", () => {
    expect(f("daily")).toMatchObject({ recurrence: "daily" });
    expect(f("every day")).toMatchObject({ recurrence: "daily" });
    expect(f("weekly")).toMatchObject({ recurrence: "weekly", weekdays: [6] });
    expect(f("weekly (Tue)")).toMatchObject({ recurrence: "weekly", weekdays: [2] });
    expect(f("weekly (Mon, Thu)")).toMatchObject({ recurrence: "weekly", weekdays: [1, 4] });
    expect(f("every Friday")).toMatchObject({ recurrence: "weekly", weekdays: [5] });
    expect(f("weekly on sunday")).toMatchObject({ recurrence: "weekly", weekdays: [0] });
  });
  it("every N units, biweekly and after N", () => {
    expect(f("every 2 weeks")).toMatchObject({ recurrence: "every_n_weeks", intervalCount: 2, weekdays: [6] });
    expect(f("every 3 weeks (Mon)")).toMatchObject({ recurrence: "every_n_weeks", intervalCount: 3, weekdays: [1] });
    expect(f("biweekly")).toMatchObject({ recurrence: "every_n_weeks", intervalCount: 2 });
    expect(f("every other week")).toMatchObject({ recurrence: "every_n_weeks", intervalCount: 2 });
    expect(f("every 90 days")).toMatchObject({ scheduleType: "after_completion", intervalCount: 90, intervalUnit: "days" });
    expect(f("after 30 days")).toMatchObject({ scheduleType: "after_completion", intervalCount: 30, intervalUnit: "days" });
    expect(f("after 2 weeks")).toMatchObject({ scheduleType: "after_completion", intervalCount: 2, intervalUnit: "weeks" });
    expect(f("every 1 day")).toMatchObject({ recurrence: "daily" });
    expect(f("every 2 years")).toMatchObject({ scheduleType: "after_completion", intervalCount: 24, intervalUnit: "months" });
  });
  it("monthly forms", () => {
    expect(f("monthly")).toMatchObject({ recurrence: "monthly_by_date", dayOfMonth: 1 });
    expect(f("monthly (1st)")).toMatchObject({ recurrence: "monthly_by_date", dayOfMonth: 1 });
    expect(f("monthly (15th)")).toMatchObject({ recurrence: "monthly_by_date", dayOfMonth: 15 });
    expect(f("monthly (2nd Sat)")).toMatchObject({ recurrence: "monthly_by_weekday", weekOfMonth: 2, weekdays: [6] });
    expect(f("monthly (last Friday)")).toMatchObject({ recurrence: "monthly_by_weekday", weekOfMonth: 5, weekdays: [5] });
    expect(f("quarterly")).toMatchObject({ recurrence: "every_n_months", intervalCount: 3 });
    expect(f("every 6 months")).toMatchObject({ recurrence: "every_n_months", intervalCount: 6 });
    expect(f("every six months")).toMatchObject({ recurrence: "every_n_months", intervalCount: 6 });
    expect(f("twice a year")).toMatchObject({ recurrence: "every_n_months", intervalCount: 6 });
  });
  it("yearly and seasonal windows", () => {
    expect(f("yearly")).toMatchObject({ recurrence: "yearly", monthOfYear: 1, dayOfMonth: 1 });
    expect(f("yearly (Oct)")).toMatchObject({ recurrence: "yearly", monthOfYear: 10, dayOfMonth: 1 });
    expect(f("annually (March 15)")).toMatchObject({ recurrence: "yearly", monthOfYear: 3, dayOfMonth: 15 });
    expect(f("yearly (Mon)")).toMatchObject({ recurrence: "yearly", note: "weekday ignored for a yearly chore" });
    expect(f("fall")).toMatchObject({ recurrence: "yearly", monthOfYear: 9, activeMonths: [9, 10, 11] });
    expect(f("spring")).toMatchObject({ activeMonths: [3, 4, 5] });
    expect(f("(Sep–Nov)")).toMatchObject({ recurrence: "yearly", monthOfYear: 9, activeMonths: [9, 10, 11] });
    expect(f("weekly (Sep-Nov)")).toMatchObject({ recurrence: "weekly", activeMonths: [9, 10, 11] });
    expect(f("monthly (winter)")).toMatchObject({ recurrence: "monthly_by_date", activeMonths: [12, 1, 2] });
  });
  it("rejects things that are not frequencies", () => {
    expect(parseFrequency("toilet")).toBeNull();
    expect(parseFrequency("wash the car")).toBeNull();
    expect(parseFrequency("")).toBeNull();
  });
  it("describes schedules in plain English", () => {
    expect(scheduleText(f("weekly (Tue)"))).toBe("Every Tuesday");
    expect(scheduleText(f("after 30 days"))).toMatch(/Every 30 days after last done/);
  });
});

describe("splitTasks", () => {
  it("splits on commas and semicolons but not inside parentheses", () => {
    expect(splitTasks("toilet, sink; mirror")).toEqual(["Toilet", "Sink", "Mirror"]);
    expect(splitTasks("clean (sink, tap), floor")).toEqual(["Clean (sink, tap)", "Floor"]);
    expect(splitTasks("a, and b.")).toEqual(["A", "B"]);
  });
});

describe("parseChoreText: inline lines", () => {
  const sample = `## Upstairs bathroom
weekly: toilet, sink, mirror, shower, floor
monthly: wash shower curtain; clean grout
- every 2 weeks: wash bath mats
## Whole house
weekly (Tue): take out trash
every 90 days: replace HVAC filter
yearly (Oct): clean gutters
`;
  const r = parseChoreText(sample);
  it("reads headings and every inline line", () => {
    expect(r.warnings).toEqual([]);
    expect(r.rows.map((x) => [x.space, x.tasks])).toEqual([
      ["Upstairs bathroom", ["Toilet", "Sink", "Mirror", "Shower", "Floor"]],
      ["Upstairs bathroom", ["Wash shower curtain", "Clean grout"]],
      ["Upstairs bathroom", ["Wash bath mats"]],
      ["", ["Take out trash"]],
      ["", ["Replace HVAC filter"]],
      ["", ["Clean gutters"]],
    ]);
  });
  it("whole house, house and everywhere headings mean no space", () => {
    for (const h of ["Whole house", "House", "Everywhere", "whole house:"]) expect(parseChoreText(`## ${h}\nweekly: x`).rows[0].space).toBe("");
  });
  it("shows lines it cannot read instead of dropping them", () => {
    const w = parseChoreText("## Kitchen\nsometimes: wipe\njust some words\nweekly:\n").warnings;
    expect(w.map((x) => x.line)).toEqual([2, 3, 4]);
    expect(w[0].reason).toMatch(/frequency/);
    expect(w[2].reason).toMatch(/no tasks/);
  });
  it("accepts the swapped form 'task: frequency'", () => {
    expect(parseChoreText("## Hall\nwash mats: every 2 weeks").rows[0]).toMatchObject({ tasks: ["Wash mats"], schedule: { recurrence: "every_n_weeks" } });
  });
});

describe("parseChoreText: bullets under a frequency line or heading", () => {
  const text = `## Kitchen
weekly:
* Clean off counters and wipe them down
* Tidy up, put things where they belong   
monthly:
- Clean oven
2. Descale kettle

`;
  it("bullet tasks keep their commas; each bullet is one task", () => {
    const r = parseChoreText(text);
    expect(r.warnings).toEqual([]);
    expect(r.rows.map((x) => [x.schedule.recurrence, x.tasks])).toEqual([
      ["weekly", ["Clean off counters and wipe them down"]],
      ["weekly", ["Tidy up, put things where they belong"]],
      ["monthly_by_date", ["Clean oven"]],
      ["monthly_by_date", ["Descale kettle"]],
    ]);
  });
  it("accepts *, -, • and numbered bullets, blank lines and trailing spaces", () => {
    const r = parseChoreText("Bathroom:\n\nweekly:\n\n• one\n- two  \n3) three\n* four, five\n");
    expect(r.rows.map((x) => x.tasks[0])).toEqual(["One", "Two", "Three", "Four, five"]);
    expect(r.rows.every((x) => x.space === "Bathroom")).toBe(true);
  });
  it("headings may be '## Name', 'Name:' or a plain line followed by bullets", () => {
    const r = parseChoreText("## A\nweekly:\n- a1\nB:\nweekly:\n- b1\nC\n- c1\n");
    expect(r.rows.map((x) => x.space)).toEqual(["A", "B", "C"]);
    expect(r.warnings).toEqual([]);
  });
  it("bullets under a heading with no frequency use the default and are flagged", () => {
    const r = parseChoreText("## Garage\n- sweep floor\n- wipe shelves\n", { defaultFrequency: "monthly" });
    expect(r.rows.every((x) => x.assumed && x.schedule.recurrence === "monthly_by_date")).toBe(true);
    expect(parseChoreText("## Garage\n- sweep floor").rows[0].schedule.recurrence).toBe("weekly"); // default weekly
    const explicit = parseChoreText("## Garage\nweekly:\n- sweep floor").rows[0];
    expect(explicit.assumed).toBeFalsy();
  });
  it("a plain frequency line (no colon) applies to the bullets below", () => {
    const r = parseChoreText("## Den\nweekly\n- dust\n- vacuum");
    expect(r.rows.map((x) => x.tasks[0])).toEqual(["Dust", "Vacuum"]);
    expect(r.rows[0].assumed).toBeFalsy();
  });
  it("comma and semicolon splitting only applies to inline 'freq: a, b' lines", () => {
    const r = parseChoreText("## X\nweekly: a, b\nmonthly:\n- c, d; e");
    expect(r.rows.map((x) => x.tasks)).toEqual([["A", "B"], ["C, d; e"]]);
  });
});

describe("CSV", () => {
  const csv = `space,task,frequency,day,assignee,minutes,notes
Kitchen,"Wipe counters, sink",weekly,Tue,Ada,15,"use the blue cloth"
Kitchen,Clean oven,monthly,,,30,
Whole house,Take out trash,weekly,Thu,,,
Garage,Sweep,sometimes,,,,
`;
  it("reads columns, quoted commas and reports bad frequencies", () => {
    const r = parseChoreText(csv);
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ space: "Kitchen", tasks: ["Wipe counters", "Sink"], assignee: "Ada", minutes: 15, notes: "use the blue cloth", schedule: { recurrence: "weekly", weekdays: [2] } });
    expect(r.rows[2].schedule.weekdays).toEqual([4]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0].reason).toMatch(/sometimes/);
  });
  it("parseCsv handles quotes and tabs", () => {
    expect(parseCsv('a,"b ""q"" c",d\n1,2,3')).toEqual([["a", 'b "q" c', "d"], ["1", "2", "3"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("planImport", () => {
  const known: KnownSpace[] = [
    { id: 1, name: "Upstairs bathroom", kind: "space" },
    { id: 2, name: "Kitchen", kind: "space" },
    { id: 3, name: "Game room", kind: "space" },
    { id: 9, name: "Blue room", kind: "house" },
    { id: 10, name: "Mia's place", kind: "external" },
  ];
  const text = `## upstairs bathroom
weekly: toilet, sink
weekly: mirror
## Garage
monthly: sweep
## Whole house
weekly (Tue): take out trash
`;
  it("matches spaces case-insensitively, flags new ones, and merges same space+frequency into one checklist chore", () => {
    const p = planImport(parseChoreText(text), known, []);
    expect(p.newSpaces).toEqual(["Garage"]);
    expect(p.chores.map((c) => [c.title, c.space.id, c.space.isNew, c.checklist.map((i) => i.text)])).toEqual([
      ["Upstairs bathroom — weekly clean", 1, false, ["Toilet", "Sink", "Mirror"]],
      ["Garage — Sweep", null, true, []],
      ["Take out trash", null, false, []],
    ]);
    expect(p.chores[2].scheduleText).toBe("Every Tuesday");
  });
  it("one chore per task when asked", () => {
    const p = planImport(parseChoreText("## Kitchen\nweekly: sink, counters"), known, [], { onePerTask: true });
    expect(p.chores.map((c) => c.title)).toEqual(["Kitchen — Sink", "Kitchen — Counters"]);
  });
  it("matches guest rooms but never external ones, and 'the' is ignored", () => {
    expect(planImport(parseChoreText("## The Blue Room\nweekly: dust"), known, []).chores[0].space).toMatchObject({ id: 9, isNew: false });
    expect(planImport(parseChoreText("## Mia's place\nweekly: dust"), known, []).chores[0].space.isNew).toBe(true);
  });
  it("'Every room' expands into one checklist item per chosen space", () => {
    const p = planImport(parseChoreText("## Every room\nweekly: dust, vacuum"), known, [], { everyRoomSpaceIds: [1, 3] });
    expect(p.chores).toHaveLength(1);
    expect(p.chores[0].space.id).toBeNull();
    expect(p.chores[0].checklist.map((i) => [i.text, i.spaceId])).toEqual([["Dust (Upstairs bathroom)", 1], ["Dust (Game room)", 3], ["Vacuum (Upstairs bathroom)", 1], ["Vacuum (Game room)", 3]]);
  });
  it("marks assumed frequency, and only when every task of a chore was assumed", () => {
    const p = planImport(parseChoreText("## Kitchen\n- wipe\n"), known, []);
    expect(p.chores[0].frequencyAssumed).toBe(true);
    const q = planImport(parseChoreText("## Kitchen\n- wipe\nweekly: sink"), known, []);
    expect(q.chores[0].frequencyAssumed).toBe(false);
  });
  it("detects duplicates (same space + title) and lists the checklist items a merge would add", () => {
    const existing: KnownChore[] = [{ id: 7, title: "Upstairs bathroom — weekly clean", roomId: 1, checklist: [{ id: "a", text: "toilet" }] }];
    const p = planImport(parseChoreText("## Upstairs bathroom\nweekly: toilet, sink, mirror"), known, existing);
    expect(p.chores[0].duplicate).toEqual({ choreId: 7, missing: ["Sink", "Mirror"] });
    const merged = mergeChecklist(existing[0].checklist, p.chores[0].checklist, (i) => ({ id: "n", text: i.text }));
    expect(merged.map((m) => m.text)).toEqual(["toilet", "Sink", "Mirror"]);
  });
  it("skips a repeated row inside the same list with a warning", () => {
    const p = planImport(parseChoreText("## Kitchen\nweekly: sink\n## Kitchen\nweekly: counters"), known, [], { onePerTask: true });
    expect(p.chores.map((c) => c.title)).toEqual(["Kitchen — Sink", "Kitchen — Counters"]);
    const q = planImport(parseChoreText("## Kitchen\nweekly: sink\nmonthly: sink"), known, [], {});
    expect(q.chores).toHaveLength(1); // same space + title is one chore
  });
  it("guesses a space type for the icon", () => {
    expect(guessSpaceType("Upstairs bathroom")).toBe("bathroom");
    expect(guessSpaceType("Kitchen")).toBe("kitchen");
    expect(guessSpaceType("Back yard")).toBe("outdoor");
    expect(guessSpaceType("Garage")).toBe("utility");
    expect(guessSpaceType("Zzz")).toBe("other");
  });
});

describe("checklist helpers", () => {
  it("lines to items strips bullets and paste works for many lines", () => {
    expect(linesToItems("- a\n* b\n3. c\n\n d ").map((i) => i.text)).toEqual(["a", "b", "c", "d"]);
  });
  it("normalizeChecklist drops junk, caps, dedupes ids", () => {
    const out = normalizeChecklist([{ id: "x", text: " a " }, { id: "x", text: "b", spaceId: 4 }, { text: "" }, 5, null, { text: "c", spaceId: "no" }]);
    expect(out.map((i) => i.text)).toEqual(["a", "b", "c"]);
    expect(new Set(out.map((i) => i.id)).size).toBe(3);
    expect(out[1].spaceId).toBe(4);
    expect(out[2].spaceId).toBeUndefined();
    expect(normalizeChecklist("nope")).toEqual([]);
  });
  it("several rooms: an item per room, or every task repeated in every room", () => {
    const rooms = [{ id: 1, name: "Living room" }, { id: 2, name: "Hallway" }];
    expect(itemsPerSpace([], rooms).map((i) => [i.text, i.spaceId])).toEqual([["Living room", 1], ["Hallway", 2]]);
    expect(withRoomItems([], rooms, false).map((i) => i.spaceId)).toEqual([1, 2]);
    const base = [{ id: "t", text: "Vacuum" }];
    expect(withRoomItems(base, rooms, true).map((i) => [i.text, i.spaceId])).toEqual([["Vacuum (Living room)", 1], ["Vacuum (Hallway)", 2]]);
    // items already pointing at a selected room are kept; items for rooms no longer selected are dropped
    const have = [{ id: "a", text: "Dust shelves", spaceId: 1 }, { id: "b", text: "Gone", spaceId: 9 }];
    expect(withRoomItems(have, rooms, false).map((i) => [i.text, i.spaceId])).toEqual([["Dust shelves", 1], ["Hallway", 2]]);
    expect(coveredRoomIds(null, withRoomItems([], rooms, false))).toEqual([1, 2]);
    expect(coveredRoomIds(5, [])).toEqual([5]);
  });
});
