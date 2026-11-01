import { describe, expect, it } from "vitest";
import { baseFromBgg, exactBase, rankBases, suggestBase } from "@/lib/parent-match";
import { bggSearch, parseBggThing } from "@/lib/bgg";

const bases = [
  { id: 1, name: "Wingspan", bggId: 266192 },
  { id: 2, name: "Catan", bggId: 13 },
  { id: 3, name: "Twilight Wingspan Remix", bggId: null },
  { id: 4, name: "Wing Commander", bggId: null },
  ...Array.from({ length: 10 }, (_, i) => ({ id: 10 + i, name: `Wintry Game ${i}`, bggId: null })),
];

describe("base game matching", () => {
  it("ranks prefix matches first, is case-insensitive, and caps at 8", () => {
    expect(rankBases(bases, "wing").map((b) => b.name)).toEqual(["Wing Commander", "Wingspan", "Twilight Wingspan Remix"]);
    expect(rankBases(bases, "WINGS")[0].name).toBe("Wingspan");
    expect(rankBases(bases, "win")).toHaveLength(8);
    expect(rankBases(bases, "  ")).toEqual([]);
    expect(rankBases(bases, "zzz")).toEqual([]);
  });
  it("an exact (case-insensitive) name selects, only when it is unambiguous", () => {
    expect(exactBase(bases, "wingspan")?.id).toBe(1);
    expect(exactBase(bases, " Catan ")?.id).toBe(2);
    expect(exactBase(bases, "wing")).toBeNull();
    expect(exactBase([...bases, { id: 99, name: "CATAN", bggId: null }], "catan")).toBeNull();
  });
  it("suggests the base from the game's own name using the expansion naming rules", () => {
    expect(suggestBase("Wingspan: Oceania Expansion", bases)?.id).toBe(1);
    expect(suggestBase("Catan - Seafarers", bases)?.id).toBe(2);
    expect(suggestBase("Catan Expansion", bases)?.id).toBe(2);
    expect(suggestBase("Wingspan", bases)).toBeNull();
    expect(suggestBase("Wingspanner", bases)).toBeNull();
    expect(suggestBase("Win", bases)).toBeNull();
  });
  it("pre-selects a base from BGG ids only when it is in the library", () => {
    expect(baseFromBgg(bases, [999, 266192])?.id).toBe(1);
    expect(baseFromBgg(bases, [999])).toBeNull();
  });
});

describe("BGG expansion mapping", () => {
  const searchXml = '<items><item type="boardgameexpansion" id="300"><name type="primary" value="Wingspan: Oceania Expansion"/></item><item type="boardgame" id="266192"><name type="primary" value="Wingspan"/></item></items>';
  const thingXml = `<items>
    <item type="boardgameexpansion" id="300"><name type="primary" value="Wingspan: Oceania Expansion"/><minplayers value="1"/><maxplayers value="5"/>
      <link type="boardgameexpansion" id="266192" value="Wingspan &amp; Co" inbound="true"/></item>
    <item type="boardgame" id="266192"><name type="primary" value="Wingspan"/><link type="boardgameexpansion" id="300" value="Wingspan: Oceania Expansion"/></item></items>`;
  it("searches both games and expansions, and marks expansions with their base", async () => {
    const urls: string[] = [];
    const fetchFn = async (url: string) => {
      urls.push(url);
      return new Response(url.includes("/search") ? searchXml : thingXml, { status: 200 });
    };
    const r = await bggSearch("wingspan", "tok", fetchFn as never);
    expect(decodeURIComponent(urls[0])).toContain("type=boardgame,boardgameexpansion");
    const exp = r.find((x) => x.bggId === 300)!;
    expect(exp.isExpansion).toBe(true);
    expect(exp.baseBggIds).toEqual([266192]);
    expect(exp.bases).toEqual([{ id: 266192, name: "Wingspan & Co" }]);
    const base = r.find((x) => x.bggId === 266192)!;
    expect(base.isExpansion).toBe(false);
    expect(base.baseBggIds).toEqual([]); // outbound links are not bases
    expect(parseBggThing('<item type="boardgame" id="1"><name type="primary" value="X"/></item>')?.bases).toEqual([]);
  });
});
