import { and, eq, gte, lte } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { loadHouse } from "./data";
import { guestUserIds, partyOf } from "./stay-guests";
import { loadFavorites } from "./favorites-data";
import { generateGroceries, favoriteTargets, planRegeneration, type GenFavoriteGuest, type GenMeal, type GuestStay } from "./groceries";
import { favoriteLabel } from "./likes";
import { entryServings, headcountForDay, staysPresent, weekDays, type MealStay } from "./meals";
import { expandEvents } from "./occurrences";
import { fmt, parseLocalInput, shiftDayKey } from "./time";

/** ADMIN-ONLY data for the Kitchen pages and actions (reads guest favorites). */

async function loadStays(house: Awaited<ReturnType<typeof loadHouse>>) {
  return house.stays
    .filter((s) => s.status === "approved")
    .map((s) => ({
      ...s,
      inHouse: !(s.roomId != null && house.roomById.get(s.roomId)?.kind === "external"),
      partySize: partyOf(s),
    }));
}

export async function loadMealWeek(weekStart: string) {
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const db = await getDb();
  const days = weekDays(weekStart);
  const [entries, recipes, rsvps] = await Promise.all([
    db.select().from(schema.mealPlanEntries).where(and(gte(schema.mealPlanEntries.date, days[0]), lte(schema.mealPlanEntries.date, days[6]))),
    db.select().from(schema.recipes),
    db.select().from(schema.eventRsvps),
  ]);
  const stays: (MealStay & { guestId: number; partnerGuestId: number | null })[] = await loadStays(house);
  const present = new Map(days.map((d) => [d, staysPresent(d, tz, stays)]));
  const ids = [...new Set([...present.values()].flat().flatMap((s) => guestUserIds(s)))];
  const favs = await loadFavorites(ids);
  const range = { from: parseLocalInput(days[0], tz), to: parseLocalInput(shiftDayKey(days[6], 1), tz) };
  const occs = expandEvents(house.events.filter((e) => e.status === "confirmed"), house.overrides, range, tz);
  const headcount = Object.fromEntries(days.map((d) => [d, headcountForDay(d, tz, stays)]));
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  return {
    tz,
    weekStart,
    recipes: recipes.map((r) => ({ id: r.id, name: r.name, servings: r.servings })).sort((a, b) => a.name.localeCompare(b.name)),
    days: days.map((date) => {
      const names = (id: number | null) => (id ? (house.userById.get(id)?.name ?? "Someone") : null);
      const here = present.get(date) ?? [];
      const people = [...new Set(here.flatMap((s) => guestUserIds(s)))];
      const dayStart = parseLocalInput(date, tz);
      const dayEnd = parseLocalInput(shiftDayKey(date, 1), tz);
      const dayEvents = occs.filter((o) => o.startAt < dayEnd && o.endAt > dayStart).map((o) => ({
        title: o.title,
        n: rsvps.filter((r) => r.eventId === o.eventId && r.occurrenceStart.getTime() === o.originalStart.getTime() && (r.rsvp === "yes" || r.rsvp === "maybe")).length,
      }));
      return {
        date,
        label: fmt(dayStart, tz, "EEE MMM d"),
        headcount: headcount[date],
        events: dayEvents,
        people: people.map((id) => ({ id, name: names(id) ?? "Someone", likes: (favs.get(id) ?? []).map(favoriteLabel) })),
        entries: entries
          .filter((e) => e.date === date)
          .sort((a, b) => ["breakfast", "lunch", "dinner", "snack", "other"].indexOf(a.slot) - ["breakfast", "lunch", "dinner", "snack", "other"].indexOf(b.slot))
          .map((e) => ({
            id: e.id,
            slot: e.slot,
            title: e.recipeId ? (recipeById.get(e.recipeId)?.name ?? "Recipe") : (e.freeText ?? "Meal"),
            recipeId: e.recipeId,
            freeText: e.freeText,
            override: e.servings,
            servings: entryServings(e, headcount),
            notes: e.notes,
            hasRecipe: !!e.recipeId,
          })),
      };
    }),
  };
}

/** Builds the pure generator input for one week from the database. */
export async function buildGroceryInput(weekStart: string, opts: { includeNearby: boolean; includeRsvp: boolean }) {
  const house = await loadHouse();
  const tz = house.settings.timezone;
  const db = await getDb();
  const days = weekDays(weekStart);
  const [entries, recipes, supplies, rsvps] = await Promise.all([
    db.select().from(schema.mealPlanEntries).where(and(gte(schema.mealPlanEntries.date, days[0]), lte(schema.mealPlanEntries.date, days[6]))),
    db.select().from(schema.recipes),
    db.select().from(schema.supplyItems),
    db.select().from(schema.eventRsvps),
  ]);
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  const stays = await loadStays(house);
  const headcount = Object.fromEntries(days.map((d) => [d, headcountForDay(d, tz, stays)]));
  const meals: GenMeal[] = entries.map((e) => {
    const r = e.recipeId ? recipeById.get(e.recipeId) : undefined;
    return { date: e.date, label: r?.name ?? e.freeText ?? "Meal", servings: entryServings(e, headcount), recipe: r ? { servings: r.servings, ingredients: r.ingredients } : null };
  });
  const ids = [...new Set(stays.flatMap((s) => guestUserIds(s)))];
  let rsvpUserIds: number[] = [];
  if (opts.includeRsvp) {
    const range = { from: parseLocalInput(days[0], tz), to: parseLocalInput(shiftDayKey(days[6], 1), tz) };
    const occs = expandEvents(house.events.filter((e) => e.status === "confirmed"), house.overrides, range, tz);
    const keys = new Set(occs.map((o) => `${o.eventId}@${o.originalStart.getTime()}`));
    rsvpUserIds = [...new Set(rsvps.filter((r) => keys.has(`${r.eventId}@${r.occurrenceStart.getTime()}`) && (r.rsvp === "yes" || r.rsvp === "maybe")).map((r) => r.userId))];
  }
  const favs = await loadFavorites([...ids, ...rsvpUserIds]);
  const nameOf = (id: number) => house.userById.get(id)?.name ?? "Someone";
  const guestStays: GuestStay[] = stays.map((s) => ({
    ...s,
    external: !s.inHouse,
    guestName: nameOf(s.guestId),
    partnerName: s.partnerGuestId ? nameOf(s.partnerGuestId) : null,
    others: guestUserIds(s).filter((id) => id !== s.guestId).map((id) => ({ name: nameOf(id), favorites: favs.get(id) ?? [] })),
    guestFavorites: favs.get(s.guestId) ?? [],
    partnerFavorites: s.partnerGuestId ? (favs.get(s.partnerGuestId) ?? []) : [],
  }));
  const rsvpGuests: GenFavoriteGuest[] = rsvpUserIds.map((id) => ({ name: nameOf(id), favorites: favs.get(id) ?? [] }));
  return {
    weekStart,
    meals,
    guests: favoriteTargets(weekStart, tz, guestStays, { includeNearby: opts.includeNearby, rsvpGuests }),
    supplies: supplies.map((s) => ({ name: s.name, category: s.category, quantity: s.quantity, lowThreshold: s.lowThreshold })),
    staples: house.settings.staples,
  };
}

/** Create the week's list if needed and (re)generate it, preserving manual items and checked state. */
export async function regenerateGroceryList(weekStart: string, opts?: { includeNearby?: boolean; includeRsvp?: boolean }) {
  const db = await getDb();
  let list = (await db.select().from(schema.groceryLists).where(eq(schema.groceryLists.weekStart, weekStart)))[0];
  if (!list) [list] = await db.insert(schema.groceryLists).values({ weekStart, includeNearby: opts?.includeNearby ?? false, includeRsvp: opts?.includeRsvp ?? false }).returning();
  else if (opts && (opts.includeNearby !== undefined || opts.includeRsvp !== undefined)) {
    [list] = await db.update(schema.groceryLists).set({ includeNearby: opts.includeNearby ?? list.includeNearby, includeRsvp: opts.includeRsvp ?? list.includeRsvp }).where(eq(schema.groceryLists.id, list.id)).returning();
  }
  const input = await buildGroceryInput(weekStart, { includeNearby: list.includeNearby, includeRsvp: list.includeRsvp });
  const generated = generateGroceries(input);
  const existing = await db.select().from(schema.groceryItems).where(eq(schema.groceryItems.listId, list.id));
  const plan = planRegeneration(existing.map((e) => ({ id: e.id, sourceKey: e.sourceKey, manual: e.manual, checked: e.checked })), generated);
  for (const u of plan.update) await db.update(schema.groceryItems).set({ name: u.line.name, qty: u.line.qty, unit: u.line.unit, aisle: u.line.aisle, sources: u.line.sources }).where(eq(schema.groceryItems.id, u.id));
  for (const id of plan.remove) await db.delete(schema.groceryItems).where(eq(schema.groceryItems.id, id));
  if (plan.insert.length) await db.insert(schema.groceryItems).values(plan.insert.map((l) => ({ listId: list.id, name: l.name, qty: l.qty, unit: l.unit, aisle: l.aisle, sources: l.sources, sourceKey: l.sourceKey, manual: false })));
  return { list, inserted: plan.insert.length, updated: plan.update.length, removed: plan.remove.length };
}
