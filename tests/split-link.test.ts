import { afterEach, describe, expect, it } from "vitest";
import { buildSplitLink, cleanAmount, splitHrefFor, tallyLinkBase, tallyVisibleFor } from "@/lib/integration/split-link";

const BASE = "https://tally.example.com";
const parse = (u: string) => new URL(u);

describe("buildSplitLink", () => {
  it("builds the contract shape", () => {
    const u = buildSplitLink(BASE, { kind: "stay", id: 12, occasion: "Sam · Library Loft", date: "2026-12-05", amount: 84.5, people: [3, 9], names: ["Pat"] });
    expect(u.startsWith(`${BASE}/expenses/new?`)).toBe(true);
    const p = parse(u).searchParams;
    expect(p.get("gp")).toBe("stay:12");
    expect(p.get("occasion")).toBe("Sam · Library Loft");
    expect(p.get("date")).toBe("2026-12-05");
    expect(p.get("amount")).toBe("84.50");
    expect(p.get("people")).toBe("3,9");
    expect(p.get("names")).toBe("Pat");
  });
  it("encodes ids that contain colons (event occurrences)", () => {
    const u = buildSplitLink(BASE, { kind: "event", id: "7-2026-12-05T20:00:00.000Z" });
    expect(u).toContain("gp=event%3A7-2026-12-05T20%3A00%3A00.000Z");
    expect(parse(u).searchParams.get("gp")).toBe("event:7-2026-12-05T20:00:00.000Z");
  });
  it("encodes each name on its own so commas inside a name survive", () => {
    const u = buildSplitLink(BASE, { kind: "stay", id: 1, names: ["Smith, Jo", "Ana & Bo", "Zoë"] });
    expect(u).toContain("names=Smith%2C%20Jo,Ana%20%26%20Bo,Zo%C3%AB");
    const names = parse(u).searchParams.get("names")!;
    // the separators between names are the only raw commas
    expect(u.split("names=")[1].split(",")).toHaveLength(3);
    expect(names.split(",").length).toBe(4); // decoded, the comma in "Smith, Jo" is back
  });
  it("escapes ampersands, equals signs, hashes and unicode in the occasion", () => {
    const u = buildSplitLink(BASE, { kind: "event", id: "4-2026-12-05T20:00:00.000Z", occasion: "Pizza & games = fun #1 — café" });
    expect(u).not.toMatch(/occasion=[^&]*[ #=]/);
    expect(parse(u).searchParams.get("occasion")).toBe("Pizza & games = fun #1 — café");
  });
  it("leaves out empty fields", () => {
    const u = buildSplitLink(BASE, { kind: "grocery", id: "2026-11-23", occasion: "  ", date: "", amount: null, people: [], names: [] });
    expect(u).toBe(`${BASE}/expenses/new?gp=grocery%3A2026-11-23`);
    expect(buildSplitLink(BASE, { kind: "chore", id: 5, amount: 0, people: [" "], names: [""] })).toBe(`${BASE}/expenses/new?gp=chore%3A5`);
  });
  it("drops a malformed date and a non-positive or non-numeric amount", () => {
    const u = buildSplitLink(BASE, { kind: "restock", id: "3-2026-12-05", date: "12/05/2026", amount: "abc" });
    expect(u).toBe(`${BASE}/expenses/new?gp=restock%3A3-2026-12-05`);
    expect(cleanAmount("$1,234.5")).toBe("1234.50");
    expect(cleanAmount(-3)).toBeNull();
    expect(cleanAmount("")).toBeNull();
  });
  it("de-duplicates people and tolerates a trailing slash on the base", () => {
    const u = buildSplitLink(`${BASE}/`, { kind: "event", id: "1-x", people: [2, "2", 5] });
    expect(u.startsWith(`${BASE}/expenses/new?`)).toBe(true);
    expect(parse(u).searchParams.get("people")).toBe("2,5");
  });
});

describe("gp values", () => {
  it("every kind produces a value Tally accepts, before encoding", () => {
    const inputs = [
      { kind: "stay", id: 12 }, { kind: "event", id: "7-2026-12-05T20:00:00.000Z" }, { kind: "grocery", id: "2026-11-23" },
      { kind: "restock", id: "3-2026-11-23" }, { kind: "chore", id: 99 },
    ] as const;
    for (const i of inputs) {
      const gp = parse(buildSplitLink(BASE, i)).searchParams.get("gp")!;
      expect(gp).toMatch(/^(stay|event|grocery|restock|chore):[A-Za-z0-9_.:+-]{1,150}$/);
    }
  });
});

describe("visibility", () => {
  const prev = { b: process.env.TALLY_BASE_URL, s: process.env.TALLY_LINK_SECRET };
  const restore = (k: string, v?: string) => { if (v == null) delete process.env[k]; else process.env[k] = v; };
  afterEach(() => { restore("TALLY_BASE_URL", prev.b); restore("TALLY_LINK_SECRET", prev.s); });
  it("needs TALLY_LINK_SECRET, and defaults the address like the signed client", () => {
    process.env.TALLY_LINK_SECRET = "x".repeat(40);
    delete process.env.TALLY_BASE_URL;
    expect(tallyLinkBase()).toBe("https://tally.chiyoung.kim");
    expect(tallyVisibleFor({ role: "admin" })).toBe("https://tally.chiyoung.kim");
  });
  it("is off without TALLY_LINK_SECRET, even with TALLY_BASE_URL", () => {
    delete process.env.TALLY_LINK_SECRET;
    process.env.TALLY_BASE_URL = BASE;
    expect(tallyLinkBase()).toBeNull();
    expect(tallyVisibleFor({ role: "admin" })).toBeNull();
    expect(splitHrefFor({ role: "admin" }, { kind: "stay", id: 1 })).toBeNull();
  });
  it("shows for admins, and for visitors only with tallyAccess", () => {
    process.env.TALLY_LINK_SECRET = "x".repeat(40);
    process.env.TALLY_BASE_URL = `${BASE}/`;
    expect(tallyVisibleFor({ role: "admin" })).toBe(BASE);
    expect(tallyVisibleFor({ role: "visitor", tallyAccess: true })).toBe(BASE);
    expect(tallyVisibleFor({ role: "visitor", tallyAccess: false })).toBeNull();
    expect(tallyVisibleFor({ role: "visitor" })).toBeNull();
    expect(tallyVisibleFor(null)).toBeNull();
  });
  it("ignores a junk setting", () => {
    process.env.TALLY_LINK_SECRET = "x".repeat(40);
    process.env.TALLY_BASE_URL = "javascript:alert(1)";
    expect(tallyLinkBase()).toBeNull();
    process.env.TALLY_BASE_URL = "not a url";
    expect(tallyLinkBase()).toBeNull();
  });
});
