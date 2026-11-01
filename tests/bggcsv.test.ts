import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { filterRows, isDuplicate, parseCollection, parseCsv } from "@/lib/bggcsv";
import { clearBggCache, fetchBggThings, mergeMissing } from "@/lib/bgg";

const csv = readFileSync(path.join(__dirname, "fixtures/bgg-collection.csv"), "utf8");

describe("BGG collection CSV", () => {
  it("parses quoted fields, escaped quotes, CRLF and BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
  });
  it("parses by header name with realistic columns", () => {
    const { rows, error } = parseCollection(csv);
    expect(error).toBeUndefined();
    expect(rows).toHaveLength(6);
    const wing = rows.find((r) => r.name === "Wingspan")!;
    expect(wing).toMatchObject({ bggId: 266192, minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, complexity: 2.44, own: true, expansion: false });
    expect(rows.find((r) => r.name.startsWith("Ticket"))!.name).toBe('Ticket to Ride, Europe "Special"');
  });
  it("falls back to maxplaytime when playingtime is 0 and keeps avgweight to two decimals (clamped 1-5)", () => {
    const g = parseCollection(csv).rows.find((r) => r.name === "Gloomhaven")!;
    expect(g.playTimeMinutes).toBe(120);
    expect(g.complexity).toBe(3.9);
    expect(parseCollection(csv).rows.find((r) => r.name === "Codenames")!.complexity).toBe(1.27);
  });
  it("by default keeps only owned, non-expansion games", () => {
    const rows = filterRows(parseCollection(csv).rows, {}).map((r) => r.name);
    expect(rows).toEqual(["Wingspan", "Codenames", "Azul", 'Ticket to Ride, Europe "Special"']);
    expect(filterRows(parseCollection(csv).rows, { includeUnowned: true })).toHaveLength(5);
    expect(filterRows(parseCollection(csv).rows, { includeExpansions: true })).toHaveLength(5);
    expect(filterRows(parseCollection(csv).rows, { includeUnowned: true, includeExpansions: true })).toHaveLength(6);
  });
  it("tolerates missing columns", () => {
    const { rows } = parseCollection("objectname,own\nFoo,1\nBar,0\n");
    expect(rows[0]).toMatchObject({ name: "Foo", bggId: null, minPlayers: null, complexity: null, own: true });
    expect(rows[1].own).toBe(false);
    expect(parseCollection("objectname\nFoo\n").rows[0].own).toBe(true);
  });
  it("rejects files that are not BGG exports", () => {
    expect(parseCollection("title,year\nx,1").error).toMatch(/objectname/);
    expect(parseCollection("").error).toBeTruthy();
  });
  it("detects duplicates by bggId or case-insensitive name", () => {
    const existing = [{ bggId: 266192, name: "Something else" }, { bggId: null, name: "CODENAMES" }];
    expect(isDuplicate({ bggId: 266192, name: "Wingspan" }, existing)).toBe(true);
    expect(isDuplicate({ bggId: 1, name: "codenames" }, existing)).toBe(true);
    expect(isDuplicate({ bggId: 2, name: "Azul" }, existing)).toBe(false);
  });
});

describe("BGG fill", () => {
  beforeEach(() => clearBggCache());
  it("never overwrites fields that are already set", () => {
    const bgg = { bggId: 1, name: "X", minPlayers: 2, maxPlayers: 4, playTimeMinutes: 60, complexity: 3, description: "bgg desc", imageUrl: "http://img" };
    const game = { minPlayers: 1, maxPlayers: null, playTimeMinutes: null, complexity: 5, description: "mine", imageUrl: "" };
    expect(mergeMissing(game, bgg)).toEqual({ maxPlayers: 4, playTimeMinutes: 60, imageUrl: "http://img" });
  });
  it("batches at most 20 ids per request, spaces them out, and caches", async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      void init;
      calls.push(url);
      const ids = new URL(url).searchParams.get("id")!.split(",");
      const xml = `<items>${ids.map((i) => `<item type="boardgame" id="${i}"><name type="primary" value="G${i}"/><minplayers value="2"/><maxplayers value="4"/></item>`).join("")}</items>`;
      return new Response(xml, { status: 200 });
    });
    const sleep = vi.fn(async () => {});
    const ids = Array.from({ length: 45 }, (_, i) => i + 1);
    const out = await fetchBggThings(ids, "tok", { fetchFn, sleep, delayMs: 1100 });
    expect(out.size).toBe(45);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    for (const c of calls) expect(new URL(c).searchParams.get("id")!.split(",").length).toBeLessThanOrEqual(20);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer tok" } });
    await fetchBggThings(ids, "tok", { fetchFn, sleep });
    expect(fetchFn).toHaveBeenCalledTimes(3); // cached
  });
});
