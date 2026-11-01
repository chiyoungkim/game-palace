import { describe, expect, it } from "vitest";
import { generateGroceries, groceryText, planRegeneration, favoriteTargets, type GroceryInput, type GuestStay } from "@/lib/groceries";
import { fmtQty, guessAisle, normName, parseIngredientLine, parseIngredients } from "@/lib/ingredients";
import { likesLine } from "@/lib/likes";
import { entryServings, headcountForDay, mondayOf, staysPresent, weekDays } from "@/lib/meals";
import { parseLocalInput } from "@/lib/time";

const TZ = "America/New_York";

describe("ingredient parser", () => {
  it("reads quantity, unit and name", () => {
    expect(parseIngredientLine("2 lb chicken thighs")).toMatchObject({ qty: 2, unit: "lb", name: "chicken thighs", aisle: "meat" });
    expect(parseIngredientLine("1 can black beans")).toMatchObject({ qty: 1, unit: "can", name: "black beans" });
  });
  it("accepts a bare name, fractions, unicode fractions and bullets", () => {
    expect(parseIngredientLine("salt")).toMatchObject({ qty: null, unit: null, name: "salt" });
    expect(parseIngredientLine("1 1/2 cups flour")).toMatchObject({ qty: 1.5, unit: "cup", name: "flour" });
    expect(parseIngredientLine("½ tsp cumin")).toMatchObject({ qty: 0.5, unit: "tsp", name: "cumin" });
    expect(parseIngredientLine("- 3 eggs")).toMatchObject({ qty: 3, unit: null, name: "eggs" });
    expect(parseIngredientLine("2 cloves garlic, minced")).toMatchObject({ qty: 2, name: "garlic" });
  });
  it("skips blank lines and never throws on odd input", () => {
    expect(parseIngredients("\n\n  \n1 onion\n")).toHaveLength(1);
    expect(parseIngredientLine("")).toBeNull();
    expect(() => parseIngredientLine("!!! ??? 1/0 cups")).not.toThrow();
  });
  it("guesses aisles and normalizes names", () => {
    expect(guessAisle("milk")).toBe("dairy");
    expect(guessAisle("zzzz unknown")).toBe("other");
    expect(normName("Tomatoes")).toBe(normName("tomato"));
    expect(fmtQty(1.5)).toBe("1½");
  });
});

const recipe = (servings: number, ingredients: { name: string; qty: number | null; unit: string | null }[]) => ({ servings, ingredients: ingredients.map((i) => ({ ...i, aisle: guessAisle(i.name) })) });
const base = (over: Partial<GroceryInput> = {}): GroceryInput => ({ weekStart: "2026-11-02", meals: [], guests: [], supplies: [], staples: [], ...over });

describe("grocery generation", () => {
  it("scales by servings and merges the same name+unit across meals, keeping different units separate", () => {
    const r = recipe(4, [{ name: "ground beef", qty: 1, unit: "lb" }, { name: "cheese", qty: 1, unit: "cup" }]);
    const r2 = recipe(2, [{ name: "ground beef", qty: 1, unit: "lb" }, { name: "cheese", qty: 100, unit: "g" }]);
    const lines = generateGroceries(base({ meals: [
      { date: "2026-11-02", label: "Tacos", servings: 8, recipe: r },
      { date: "2026-11-03", label: "Burgers", servings: 2, recipe: r2 },
    ] }));
    const beef = lines.find((l) => l.name === "ground beef")!;
    expect(beef.qty).toBe(3); // 2 + 1
    expect(beef.sources.join(" ")).toContain("Tacos");
    expect(beef.sources.join(" ")).toContain("Burgers");
    const cheeses = lines.filter((l) => l.name === "cheese");
    expect(cheeses.map((c) => c.unit).sort()).toEqual(["cups", "g"]);
    expect(cheeses.find((c) => c.unit === "cups")!.qty).toBe(2);
  });
  it("ignores free-text meals without a recipe", () => {
    expect(generateGroceries(base({ meals: [{ date: "2026-11-02", label: "Takeout", servings: 4, recipe: null }] }))).toEqual([]);
  });
  it("adds one line per favorite deduped across guests, with each name as a source", () => {
    const lines = generateGroceries(base({ guests: [
      { name: "Alex", favorites: [{ category: "drink", item: "LaCroix", notes: "lime" }, { category: "snack", item: "Takis", notes: null }] },
      { name: "Jordan", favorites: [{ category: "drink", item: "lacroix", notes: "Lime" }] },
    ] }));
    const lacroix = lines.filter((l) => /lacroix/i.test(l.name));
    expect(lacroix).toHaveLength(1);
    expect(lacroix[0].aisle).toBe("drinks");
    expect(lacroix[0].sources).toEqual(expect.arrayContaining(["for Alex", "for Jordan"]));
    expect(lines.find((l) => /takis/i.test(l.name))!.aisle).toBe("snacks");
  });
  it("restocks kitchen supplies at or below threshold only", () => {
    const lines = generateGroceries(base({ supplies: [
      { name: "Coffee beans", category: "kitchen", quantity: 1, lowThreshold: 1 },
      { name: "Snack stash", category: "kitchen", quantity: 8, lowThreshold: 3 },
      { name: "Shampoo", category: "toiletries", quantity: 0, lowThreshold: 4 },
    ] }));
    expect(lines.map((l) => l.name)).toEqual(["Coffee beans"]);
    expect(lines[0].sources.join(" ")).toMatch(/restock|low/i);
  });
  it("weekly staples every week, biweekly staples every other week", () => {
    const staples = [
      { name: "milk", qty: 1, unit: "gallon", aisle: "dairy", frequency: "weekly" as const },
      { name: "coffee", qty: 1, unit: "bag", aisle: "pantry", frequency: "biweekly" as const },
    ];
    const a = generateGroceries(base({ weekStart: "2026-11-02", staples })).map((l) => l.name);
    const b = generateGroceries(base({ weekStart: "2026-11-09", staples })).map((l) => l.name);
    expect(a).toContain("milk");
    expect(b).toContain("milk");
    expect(a.includes("coffee")).not.toBe(b.includes("coffee"));
  });
  it("copy-as-text groups by aisle and leaves checked items out", () => {
    const t = groceryText([
      { name: "apples", qty: 2, unit: "lb", aisle: "produce", checked: false },
      { name: "milk", qty: null, unit: null, aisle: "dairy", checked: true },
      { name: "cheese", qty: 1, unit: null, aisle: "dairy", checked: false },
    ], ["produce", "dairy"]);
    expect(t).toBe("PRODUCE\n- 2 lb apples\n\nDAIRY\n- 1 cheese");
  });
});

describe("regeneration", () => {
  const line = (k: string) => ({ sourceKey: k, name: k, qty: 1, unit: null, aisle: "other", sources: [] });
  it("keeps manual items, updates surviving sources in place, drops vanished unchecked ones, keeps vanished checked ones", () => {
    const plan = planRegeneration(
      [
        { id: 1, sourceKey: null, manual: true, checked: false },
        { id: 2, sourceKey: "meal:a|", manual: false, checked: true },
        { id: 3, sourceKey: "meal:gone|", manual: false, checked: false },
        { id: 4, sourceKey: "meal:gone2|", manual: false, checked: true },
      ],
      [line("meal:a|"), line("meal:new|")],
    );
    expect(plan.update.map((u) => u.id)).toEqual([2]);
    expect(plan.remove).toEqual([3]);
    expect(plan.insert.map((i) => i.sourceKey)).toEqual(["meal:new|"]);
  });
});

describe("week and headcount helpers", () => {
  const stay = (over: Partial<GuestStay> = {}): GuestStay => ({
    guestId: 1, partnerGuestId: null, status: "approved",
    arriveAt: parseLocalInput("2026-11-03T15:00", TZ), departAt: parseLocalInput("2026-11-05T11:00", TZ),
    inHouse: true, external: false, guestName: "Alex", partnerName: null, guestFavorites: [{ category: "drink", item: "LaCroix", notes: null }], partnerFavorites: [],
    ...over,
  });
  it("finds the Monday and the seven days", () => {
    expect(mondayOf("2026-11-01")).toBe("2026-10-26"); // Sunday
    expect(mondayOf("2026-11-02")).toBe("2026-11-02");
    expect(weekDays("2026-11-02")).toHaveLength(7);
  });
  it("headcount = 2 hosts + approved house stay party sizes present that day", () => {
    const stays = [stay({ partnerGuestId: 2 }), stay({ guestId: 3, status: "pending" }), stay({ guestId: 4, inHouse: false, external: true })];
    expect(headcountForDay("2026-11-02", TZ, stays)).toBe(2);
    expect(headcountForDay("2026-11-04", TZ, stays)).toBe(4);
    expect(staysPresent("2026-11-06", TZ, stays)).toHaveLength(0);
  });
  it("auto servings use the headcount, an override wins", () => {
    expect(entryServings({ date: "d", servings: null }, { d: 5 })).toBe(5);
    expect(entryServings({ date: "d", servings: 9 }, { d: 5 })).toBe(9);
  });
  it("favorite targets: house stays only by default, nearby on request, RSVP people on request", () => {
    const stays = [stay(), stay({ guestId: 9, inHouse: false, external: true, guestName: "Far", guestFavorites: [{ category: "snack", item: "Chips", notes: null }] })];
    expect(favoriteTargets("2026-11-02", TZ, stays, { includeNearby: false }).map((g) => g.name)).toEqual(["Alex"]);
    expect(favoriteTargets("2026-11-02", TZ, stays, { includeNearby: true }).map((g) => g.name)).toEqual(["Alex", "Far"]);
    expect(favoriteTargets("2026-11-02", TZ, stays, { includeNearby: false, rsvpGuests: [{ name: "Rae", favorites: [{ category: "food", item: "Pie", notes: null }] }] }).map((g) => g.name)).toEqual(["Alex", "Rae"]);
    expect(favoriteTargets("2026-12-14", TZ, stays, { includeNearby: true })).toEqual([]);
  });
  it("likes line", () => {
    expect(likesLine("Alex Rivera", [{ category: "drink", item: "LaCroix", notes: "lime" }, { category: "snack", item: "Takis", notes: null }])).toBe("Alex likes: LaCroix (lime), Takis");
    expect(likesLine("Alex", [])).toBeNull();
  });
});

import { buyable, nameForQty } from "@/lib/ingredients";

describe("buyable shopping quantities", () => {
  const b = (name: string, qty: number | null, unit: string | null, aisle = "other") => buyable({ name, qty, unit, aisle });
  it("rounds count-like units and unitless items up to whole numbers", () => {
    expect(b("black beans", 1 / 3, "can")).toEqual({ name: "black beans", qty: 1, unit: "can" });
    expect(b("garlic", 2 / 3, "clove")).toEqual({ name: "garlic", qty: 1, unit: "clove" });
    expect(b("garlic", 2.1, "clove")).toMatchObject({ qty: 3, unit: "cloves" });
    expect(b("lettuce", 2.5, "head")).toMatchObject({ qty: 3, unit: "heads" });
    expect(b("tomatoes", 2.2, null)).toEqual({ name: "tomatoes", qty: 3, unit: null });
    expect(b("taco seasoning", 2.5, "packet")).toMatchObject({ qty: 3, unit: "packets" });
    expect(b("cilantro", 1.2, "bunch")).toMatchObject({ qty: 2, unit: "bunches" });
  });
  it("drops small measured amounts and 'to taste'", () => {
    expect(b("chili powder", 0.33, "tbsp", "pantry")).toEqual({ name: "chili powder", qty: null, unit: null });
    expect(b("cumin", 1, "tsp")).toMatchObject({ qty: null, unit: null });
    expect(b("salt", 1, "pinch")).toMatchObject({ qty: null });
    expect(b("pepper to taste", 2, null)).toEqual({ name: "pepper", qty: null, unit: null });
    expect(b("butter", 0.5, "tbsp", "dairy")).toMatchObject({ qty: null });
    expect(b("butter", 0.5, "cup", "dairy")).toMatchObject({ qty: null });
    expect(b("butter", 2, "stick", "dairy")).toMatchObject({ qty: 2, unit: "sticks" });
    expect(b("butter", 1, "cup", "dairy")).toMatchObject({ qty: 1, unit: "cup" });
    expect(b("salt", null, null)).toMatchObject({ qty: null });
  });
  it("rounds measured amounts to quarters (grams and ml to whole numbers)", () => {
    expect(b("chicken thighs", 2.49, "lb")).toMatchObject({ qty: 2.5, unit: "lb" });
    expect(b("flour", 0.7, "cup")).toMatchObject({ qty: 0.75, unit: "cup" });
    expect(b("rice", 2.5, "cup")).toMatchObject({ qty: 2.5, unit: "cups" });
    expect(b("flour", 0.05, "cup")).toMatchObject({ qty: 0.25 });
    expect(b("sugar", 123.4, "g")).toMatchObject({ qty: 123 });
  });
  it("pluralizes by quantity", () => {
    expect(nameForQty("eggs", 1)).toBe("egg");
    expect(nameForQty("egg", 2)).toBe("eggs");
    expect(nameForQty("lemons", 1)).toBe("lemon");
    expect(nameForQty("lemon", 3)).toBe("lemons");
    expect(nameForQty("tomato", 3)).toBe("tomatoes");
    expect(nameForQty("tomatoes", 1)).toBe("tomato");
    expect(nameForQty("red onion", 2)).toBe("red onions");
    expect(nameForQty("berry", 2)).toBe("berries");
    expect(nameForQty("hummus", 2)).toBe("hummus");
    expect(b("eggs", 1.2, null)).toMatchObject({ name: "eggs", qty: 2 });
    expect(b("eggs", 0.5, null)).toMatchObject({ name: "egg", qty: 1 });
  });
  it("generated lines apply the rules and merge sources per recipe", () => {
    const r = { servings: 4, ingredients: [{ name: "eggs", qty: 1, unit: null, aisle: "dairy" }, { name: "chili powder", qty: 1, unit: "tbsp", aisle: "pantry" }, { name: "black beans", qty: 1, unit: "can", aisle: "pantry" }] };
    const lines = generateGroceries({ weekStart: "2026-11-02", guests: [], supplies: [], staples: [], meals: [
      { date: "2026-11-02", label: "Tacos", servings: 2, recipe: r },
      { date: "2026-11-05", label: "Tacos", servings: 8, recipe: r },
      { date: "2026-11-06", label: "Chili", servings: 2, recipe: r },
    ] });
    const eggs = lines.find((l) => /egg/.test(l.name))!;
    expect(eggs).toMatchObject({ name: "eggs", qty: 3 }); // 0.5 + 2 + 0.5 -> 3
    expect(eggs.sources).toEqual(["Tacos ×10", "Chili ×2"]);
    expect(lines.find((l) => l.name === "chili powder")).toMatchObject({ qty: null, unit: null });
    expect(lines.find((l) => /beans/.test(l.name))).toMatchObject({ qty: 3, unit: "cans" });
    expect(lines.every((l) => l.qty == null || Number.isInteger(l.qty * 4))).toBe(true);
  });
  it("regeneration keys are unchanged by display rounding", () => {
    const r = { servings: 4, ingredients: [{ name: "garlic", qty: 1, unit: "clove", aisle: "produce" }] };
    const [l] = generateGroceries({ weekStart: "2026-11-02", guests: [], supplies: [], staples: [], meals: [{ date: "2026-11-02", label: "X", servings: 1, recipe: r }] });
    expect(l.sourceKey).toBe("meal:garlic|clove");
  });
});
