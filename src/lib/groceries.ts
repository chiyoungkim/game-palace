import { buyable, guessAisle, normName, type Aisle } from "./ingredients";
import { favoriteLabel } from "./likes";
import { weekIndexOf, weekDays, staysPresent, type MealStay } from "./meals";

export interface GenLine {
  sourceKey: string;
  name: string;
  qty: number | null;
  unit: string | null;
  aisle: string;
  sources: string[];
}

export interface GenMeal {
  date: string;
  label: string;
  servings: number;
  recipe: { servings: number; ingredients: { name: string; qty: number | null; unit: string | null; aisle: string }[] } | null;
}
export interface GenFavoriteGuest {
  name: string;
  favorites: { category: string; item: string; notes: string | null }[];
}
export interface GenSupply {
  name: string;
  category: string;
  quantity: number;
  lowThreshold: number;
}
export interface GenStaple {
  name: string;
  qty: number | null;
  unit: string | null;
  aisle: string;
  frequency: "weekly" | "biweekly";
}

export interface GroceryInput {
  weekStart: string;
  meals: GenMeal[];
  guests: GenFavoriteGuest[];
  supplies: GenSupply[];
  staples: GenStaple[];
}

const first = (n: string) => n.trim().split(/\s+/)[0] || n;
const FAV_AISLE: Record<string, Aisle | undefined> = { snack: "snacks", drink: "drinks" };

/**
 * Pure grocery generator. Lines are keyed by `sourceKey` so a regenerate can update them in place.
 * Same name + same unit merge (quantities add); the same name in different units stays on separate lines.
 */
export function generateGroceries(input: GroceryInput): GenLine[] {
  const out = new Map<string, GenLine>();
  const mealServings = new Map<string, Map<string, number>>(); // line key -> recipe label -> summed servings

  for (const m of input.meals) {
    if (!m.recipe || m.recipe.servings <= 0) continue;
    const factor = m.servings / m.recipe.servings;
    for (const ing of m.recipe.ingredients) {
      const key = `meal:${normName(ing.name)}|${ing.unit ?? ""}`;
      const byLabel = mealServings.get(key) ?? new Map<string, number>();
      byLabel.set(m.label, (byLabel.get(m.label) ?? 0) + m.servings);
      mealServings.set(key, byLabel);
      const src = m.label;
      const scaled = ing.qty != null ? ing.qty * factor : null;
      const cur = out.get(key);
      if (cur) {
        if (scaled != null) cur.qty = (cur.qty ?? 0) + scaled;
        if (!cur.sources.includes(src)) cur.sources.push(src);
      } else out.set(key, { sourceKey: key, name: ing.name, qty: scaled, unit: ing.unit, aisle: ing.aisle, sources: [src] });
    }
  }

  for (const g of input.guests) {
    for (const f of g.favorites) {
      const key = `fav:${normName(f.item)}|${normName(f.notes ?? "")}`;
      const who = `for ${first(g.name)}`;
      const cur = out.get(key);
      if (cur) {
        if (!cur.sources.includes(who)) cur.sources.push(who);
      } else out.set(key, { sourceKey: key, name: favoriteLabel(f), qty: null, unit: null, aisle: FAV_AISLE[f.category] ?? guessAisle(f.item), sources: [who] });
    }
  }

  for (const s of input.supplies) {
    if (s.category !== "kitchen" || s.quantity > s.lowThreshold) continue;
    const key = `restock:${normName(s.name)}`;
    if (!out.has(key)) out.set(key, { sourceKey: key, name: s.name, qty: null, unit: null, aisle: guessAisle(s.name), sources: ["restock"] });
  }

  const idx = weekIndexOf(input.weekStart);
  for (const st of input.staples) {
    if (st.frequency === "biweekly" && idx % 2 !== 0) continue;
    const key = `staple:${normName(st.name)}|${st.unit ?? ""}`;
    if (!out.has(key)) out.set(key, { sourceKey: key, name: st.name, qty: st.qty, unit: st.unit, aisle: st.aisle, sources: [st.frequency === "weekly" ? "staple" : "staple (every 2 weeks)"] });
  }
  // one source per recipe with summed servings ("Tacos ×10"), then buyable quantities
  for (const [key, byLabel] of mealServings) out.get(key)!.sources = [...byLabel].map(([label, n]) => `${label} ×${n}`);
  return [...out.values()].map((l) => ({ ...l, ...buyable(l) }));
}

export interface ExistingItem {
  id: number;
  sourceKey: string | null;
  manual: boolean;
  checked: boolean;
}
export interface RegenPlan {
  insert: GenLine[];
  update: { id: number; line: GenLine }[];
  remove: number[];
}

/**
 * Regenerate without losing work: manual lines are never touched; lines whose source still exists are updated in
 * place (keeping their checked state); lines whose source is gone disappear unless already checked.
 */
export function planRegeneration(existing: ExistingItem[], generated: GenLine[]): RegenPlan {
  const byKey = new Map(generated.map((g) => [g.sourceKey, g]));
  const have = new Set<string>();
  const plan: RegenPlan = { insert: [], update: [], remove: [] };
  for (const e of existing) {
    if (e.manual || !e.sourceKey) continue;
    const g = byKey.get(e.sourceKey);
    if (g) {
      plan.update.push({ id: e.id, line: g });
      have.add(e.sourceKey);
    } else if (!e.checked) plan.remove.push(e.id);
  }
  for (const g of generated) if (!have.has(g.sourceKey)) plan.insert.push(g);
  return plan;
}

export interface GuestStay extends MealStay {
  guestName: string;
  partnerName: string | null;
  guestFavorites: GenFavoriteGuest["favorites"];
  partnerFavorites: GenFavoriteGuest["favorites"];
  /** every other member on the stay (replaces partnerName/partnerFavorites when present) */
  others?: GenFavoriteGuest[];
  /** whether this stay is at an external ("nearby") place */
  external: boolean;
}

/** Guests whose favorites to shop for: approved HOUSE stays overlapping the week, optionally nearby places and RSVP'd people. */
export function favoriteTargets(
  weekStart: string,
  tz: string,
  stays: GuestStay[],
  opts: { includeNearby: boolean; rsvpGuests?: GenFavoriteGuest[] },
): GenFavoriteGuest[] {
  const seen = new Map<string, GenFavoriteGuest>();
  const add = (name: string, favorites: GenFavoriteGuest["favorites"]) => {
    if (favorites.length === 0) return;
    if (!seen.has(name)) seen.set(name, { name, favorites });
  };
  for (const day of weekDays(weekStart)) {
    for (const s of staysPresent(day, tz, stays, { includeExternal: opts.includeNearby })) {
      add(s.guestName, s.guestFavorites);
      if (s.others) for (const o of s.others) add(o.name, o.favorites);
      else if (s.partnerName) add(s.partnerName, s.partnerFavorites);
    }
  }
  for (const g of opts.rsvpGuests ?? []) add(g.name, g.favorites);
  return [...seen.values()];
}

/** Plain-text list grouped by aisle, unchecked first. */
export function groceryText(items: { name: string; qty: number | null; unit: string | null; aisle: string; checked: boolean }[], aisleOrder: readonly string[]): string {
  const lines: string[] = [];
  for (const aisle of aisleOrder) {
    const here = items.filter((i) => i.aisle === aisle && !i.checked);
    if (here.length === 0) continue;
    lines.push(aisle.toUpperCase());
    for (const i of here) lines.push(`- ${[i.qty != null ? String(Math.round(i.qty * 100) / 100) : null, i.unit, i.name].filter(Boolean).join(" ")}`);
    lines.push("");
  }
  return lines.join("\n").trim();
}
