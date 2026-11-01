import { describe, expect, it } from "vitest";
import { parseBggSearch, parseBggThing } from "@/lib/bgg";

describe("bgg parsing", () => {
  it("parses search", () => {
    const xml = `<items total="1"><item type="boardgame" id="266192"><name type="primary" value="Wingspan"/><yearpublished value="2019"/></item></items>`;
    expect(parseBggSearch(xml)).toMatchObject([{ bggId: 266192, name: "Wingspan", year: 2019, type: "boardgame", alt: false }]);
  });
  it("parses thing", () => {
    const xml = `<items><item type="boardgame" id="266192"><image>https://x/img.jpg</image><name type="primary" sortindex="1" value="Wingspan"/><description>Birds &amp;amp; eggs</description><minplayers value="1"/><maxplayers value="5"/><playingtime value="70"/><statistics><ratings><averageweight value="2.45"/></ratings></statistics></item></items>`;
    expect(parseBggThing(xml)).toMatchObject({ bggId: 266192, name: "Wingspan", minPlayers: 1, maxPlayers: 5, playTimeMinutes: 70, imageUrl: "https://x/img.jpg", complexity: 2.45 });
  });
});
