import { describe, expect, it } from "vitest";
import { buildIcs, escapeText, foldLine, icsDate } from "@/lib/ics";

describe("ics", () => {
  const ev = { uid: "stay-1", summary: "🛏 Alex — Den, Room", start: new Date("2026-11-10T18:00:00Z"), end: new Date("2026-11-12T16:00:00Z"), description: "a;b\nline2" };
  it("formats UTC dates", () => expect(icsDate(ev.start)).toBe("20261110T180000Z"));
  it("escapes text", () => expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\;c\\\\d\\ne"));
  it("uses CRLF everywhere and ends with CRLF", () => {
    const out = buildIcs([ev], { name: "Palace", timezone: "America/New_York" });
    expect(out.endsWith("\r\n")).toBe(true);
    expect(out.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(out.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  });
  it("has stable UIDs across builds", () => {
    const a = buildIcs([ev], { name: "P", timezone: "UTC" });
    const b = buildIcs([ev], { name: "P", timezone: "UTC" });
    expect(a).toBe(b);
    expect(a).toContain("UID:stay-1@gamepalace.local");
  });
  it("folds long lines at 75 octets", () => {
    const folded = foldLine("SUMMARY:" + "x".repeat(200));
    for (const l of folded.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe("SUMMARY:" + "x".repeat(200));
  });
  it("folds multibyte text without splitting characters", () => {
    const line = "SUMMARY:" + "🛏".repeat(40);
    expect(foldLine(line).replace(/\r\n /g, "")).toBe(line);
  });
  it("writes all-day events with VALUE=DATE and an exclusive end", () => {
    const out = buildIcs([{ uid: "chore-1-2026-11-07", summary: "🧹 Vacuum", start: new Date("2026-11-07T00:00:00Z"), end: new Date("2026-11-07T00:00:00Z"), allDay: { startDay: "2026-11-07", endDay: "2026-11-08" } }], { name: "P", timezone: "UTC" });
    expect(out).toContain("DTSTART;VALUE=DATE:20261107\r\n");
    expect(out).toContain("DTEND;VALUE=DATE:20261108\r\n");
  });
});
