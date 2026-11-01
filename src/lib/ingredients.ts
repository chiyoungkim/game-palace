export const AISLES = ["produce", "dairy", "meat", "bakery", "pantry", "frozen", "drinks", "snacks", "household", "other"] as const;
export type Aisle = (typeof AISLES)[number];

export interface ParsedIngredient {
  name: string;
  qty: number | null;
  unit: string | null;
  aisle: Aisle;
}

const UNICODE_FRACTIONS: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅛": 0.125, "⅕": 0.2 };

const UNIT_ALIASES: Record<string, string> = {
  lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  oz: "oz", ounce: "oz", ounces: "oz",
  g: "g", gram: "g", grams: "g", kg: "kg", kilogram: "kg", kilograms: "kg",
  ml: "ml", milliliter: "ml", l: "l", liter: "l", litre: "l", liters: "l",
  cup: "cup", cups: "cup", c: "cup",
  tbsp: "tbsp", tbs: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp",
  tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  can: "can", cans: "can", clove: "clove", cloves: "clove", pinch: "pinch", dash: "dash",
  bunch: "bunch", bunches: "bunch", package: "package", packages: "package", pkg: "package", bag: "bag", bags: "bag",
  jar: "jar", jars: "jar", slice: "slice", slices: "slice", stick: "stick", sticks: "stick", head: "head", heads: "head",
  bottle: "bottle", bottles: "bottle", box: "box", boxes: "box", dozen: "dozen",
  packet: "packet", packets: "packet", loaf: "loaf", loaves: "loaf", piece: "piece", pieces: "piece", pcs: "piece",
};

/** Parse "1", "1/2", "1 1/2", "½", "1½", "2.5", "2-3" (first number). Returns [value, rest of string] or null. */
function takeQuantity(s: string): [number, string] | null {
  const t = s.trim();
  let m = /^(\d+)\s*([½⅓⅔¼¾⅛⅕])\s*(.*)$/.exec(t);
  if (m) return [Number(m[1]) + UNICODE_FRACTIONS[m[2]], m[3]];
  m = /^([½⅓⅔¼¾⅛⅕])\s*(.*)$/.exec(t);
  if (m) return [UNICODE_FRACTIONS[m[1]], m[2]];
  m = /^(\d+)\s+(\d+)\/(\d+)\b\s*(.*)$/.exec(t);
  if (m && Number(m[3]) > 0) return [Number(m[1]) + Number(m[2]) / Number(m[3]), m[4]];
  m = /^(\d+)\/(\d+)\b\s*(.*)$/.exec(t);
  if (m && Number(m[2]) > 0) return [Number(m[1]) / Number(m[2]), m[3]];
  m = /^(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*\d+(?:\.\d+)?\s*(.*)$/.exec(t);
  if (m) return [Number(m[1]), m[2]];
  m = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(t);
  if (m) return [Number(m[1]), m[2]];
  return null;
}

const AISLE_WORDS: [Aisle, string[]][] = [
  ["frozen", ["frozen", "ice cream", "popsicle"]],
  ["produce", ["lettuce", "tomato", "onion", "garlic", "pepper", "cilantro", "parsley", "basil", "lime", "lemon", "avocado", "potato", "carrot", "celery", "spinach", "kale", "cucumber", "apple", "banana", "berries", "berry", "mushroom", "broccoli", "zucchini", "ginger", "scallion", "jalapeno", "jalapeño", "herb", "orange", "mango", "squash", "cabbage", "corn on"]],
  ["dairy", ["milk", "cheese", "butter", "yogurt", "yoghurt", "cream", "egg", "sour cream", "parmesan", "mozzarella", "cheddar"]],
  ["meat", ["chicken", "beef", "pork", "bacon", "sausage", "steak", "turkey", "ham", "salmon", "shrimp", "fish", "lamb", "ground", "tofu"]],
  ["bakery", ["bread", "tortilla", "bun", "bagel", "roll", "pita", "naan", "baguette", "croissant"]],
  ["drinks", ["soda", "juice", "wine", "beer", "seltzer", "lacroix", "water", "coffee", "tea", "kombucha", "cola", "sparkling"]],
  ["snacks", ["chips", "cracker", "cookie", "candy", "popcorn", "pretzel", "takis", "granola bar", "nuts", "snack", "chocolate"]],
  ["household", ["paper towel", "toilet paper", "napkin", "foil", "trash bag", "detergent", "soap", "sponge", "plastic wrap", "zip", "dish"]],
  ["pantry", ["flour", "sugar", "salt", "pepper", "oil", "vinegar", "rice", "pasta", "beans", "spice", "cumin", "paprika", "sauce", "broth", "stock", "oats", "cereal", "honey", "syrup", "canned", "can ", "noodle", "lentil", "baking", "vanilla", "peanut butter", "jam", "mustard", "ketchup", "mayo", "salsa"]],
];

/** Best-effort aisle from the ingredient name. Always editable by the admin. */
export function guessAisle(name: string): Aisle {
  const n = ` ${name.toLowerCase()} `;
  for (const [aisle, words] of AISLE_WORDS) if (words.some((w) => n.includes(w.endsWith(" ") ? w : w))) {
    // a few false-friends: "pepper" in "bell pepper" is produce, in "black pepper" pantry
    if (aisle === "produce" && /black pepper|peppercorn|pepper flakes/.test(n)) continue;
    if (aisle === "dairy" && /peanut butter|butter(nut)? squash|coconut milk|cream of/.test(n)) continue;
    return aisle;
  }
  return "other";
}

/**
 * Forgiving one-line ingredient parser: "2 lb chicken thighs", "1 can black beans", "salt", "1 1/2 cups flour",
 * "½ tsp cumin", "3 eggs", "- 2 cloves garlic, minced".
 */
export function parseIngredientLine(line: string): ParsedIngredient | null {
  let s = line.replace(/^\s*(?:[-*•]|\d+[.)]\s)\s*/, "").trim();
  if (!s) return null;
  s = s.replace(/\s*\([^)]*\)\s*$/, "").trim() || s;
  let qty: number | null = null;
  let unit: string | null = null;
  const q = takeQuantity(s);
  if (q) {
    qty = Math.round(q[0] * 1000) / 1000;
    s = q[1].trim();
    const m = /^([A-Za-z]+)\.?\s*(.*)$/.exec(s);
    if (m && UNIT_ALIASES[m[1].toLowerCase()]) {
      unit = UNIT_ALIASES[m[1].toLowerCase()];
      s = m[2].trim();
    }
    s = s.replace(/^of\s+/i, "");
  }
  const name = s.split(/,|;/)[0].trim().replace(/\s+/g, " ");
  if (!name) return null;
  return { name, qty, unit, aisle: guessAisle(name) };
}

export function parseIngredients(text: string): ParsedIngredient[] {
  return text.split(/\r?\n/).map(parseIngredientLine).filter((x): x is ParsedIngredient => !!x);
}

export const fmtQty = (n: number): string => {
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  const f: [number, string][] = [[0.25, "¼"], [0.5, "½"], [0.75, "¾"], [1 / 3, "⅓"], [2 / 3, "⅔"]];
  const hit = f.find(([v]) => Math.abs(frac - v) < 0.02);
  if (Math.abs(frac) < 0.02) return String(whole || 0);
  if (hit) return `${whole || ""}${hit[1]}`;
  return String(Math.round(n * 100) / 100);
};

export function formatIngredient(i: { name: string; qty: number | null; unit: string | null }): string {
  return [i.qty != null ? fmtQty(i.qty) : null, i.unit, i.name].filter(Boolean).join(" ");
}

/** One ingredient per line, the inverse of parseIngredients (for the edit form). */
export const ingredientsToText = (list: { name: string; qty: number | null; unit: string | null }[]) => list.map(formatIngredient).join("\n");

/** Lowercase, drop parentheses, naive singular: "Tomatoes" and "tomato" merge; "hummus", "asparagus" stay. */
export function normName(name: string): string {
  let n = name.toLowerCase().replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (n.endsWith("ies") && n.length > 4) n = n.slice(0, -3) + "y";
  else if (n.endsWith("oes") && n.length > 4) n = n.slice(0, -2);
  else if (n.endsWith("s") && !/(ss|us|is)$/.test(n) && n.length > 3) n = n.slice(0, -1);
  return n;
}

// ---- Shopping-list quantities (pure) ----
const COUNT_UNITS = new Set(["can", "clove", "bunch", "head", "packet", "package", "bag", "box", "jar", "bottle", "loaf", "slice", "piece", "stick", "dozen"]);
const SMALL_UNITS = new Set(["tsp", "tbsp", "pinch", "dash"]);
const EPS = 1e-6;

const PLURAL_UNIT: Record<string, string> = { bunch: "bunches", box: "boxes", loaf: "loaves" };
export const pluralUnit = (unit: string, qty: number) => (qty > 1 + EPS ? (PLURAL_UNIT[unit] ?? unit + "s") : unit);

const UNCOUNTABLE = /(ss|us|is|hummus)$/;
/** "eggs" -> "egg", "tomatoes" -> "tomato", "berries" -> "berry"; leaves "hummus", "asparagus", "grass" alone. */
export function singularWord(w: string): string {
  const l = w.toLowerCase();
  if (UNCOUNTABLE.test(l) || l.length < 4) return w;
  if (l.endsWith("ies")) return w.slice(0, -3) + "y";
  if (/(oes|ches|shes|xes|sses)$/.test(l)) return w.slice(0, -2);
  if (l === "loaves") return w.slice(0, -3) + "f";
  if (l.endsWith("s")) return w.slice(0, -1);
  return w;
}
export function pluralWord(w: string): string {
  const l = w.toLowerCase();
  if (UNCOUNTABLE.test(l) || l.endsWith("s")) return w;
  if (/[^aeiou]y$/.test(l)) return w.slice(0, -1) + "ies";
  if (/(ch|sh|x)$/.test(l) || /[^aeiou]o$/.test(l)) return w + "es";
  return w + "s";
}
/** Pluralize/singularize the last word by quantity: 1 egg, 2 eggs, 1 lemon, 3 lemons. */
export function nameForQty(name: string, qty: number): string {
  const i = name.lastIndexOf(" ");
  const head = i < 0 ? "" : name.slice(0, i + 1);
  const last = i < 0 ? name : name.slice(i + 1);
  return head + (qty > 1 + EPS ? pluralWord(singularWord(last)) : singularWord(last));
}

const quarter = (n: number) => Math.max(0.25, Math.round(n * 4) / 4);

/** Turn a merged raw amount into something you can actually buy. */
export function buyable(line: { name: string; qty: number | null; unit: string | null; aisle: string }): { name: string; qty: number | null; unit: string | null } {
  const { qty, unit } = line;
  let { name } = line;
  const taste = /,?\s*to taste$/i.test(name);
  if (taste) name = name.replace(/,?\s*to taste$/i, "").trim();
  if (qty == null || taste) return { name, qty: null, unit: taste ? null : unit };
  // small measured amounts (spices, pantry staples): just the item name
  if (unit && SMALL_UNITS.has(unit)) return { name, qty: null, unit: null };
  if (unit === "cup" && /butter/i.test(name) && qty < 1 - EPS) return { name, qty: null, unit: null };
  if (unit && COUNT_UNITS.has(unit)) {
    const n = Math.max(1, Math.ceil(qty - EPS));
    return { name, qty: n, unit: pluralUnit(unit, n) };
  }
  if (unit == null) {
    const n = Math.max(1, Math.ceil(qty - EPS));
    return { name: nameForQty(name, n), qty: n, unit: null };
  }
  if (unit === "g" || unit === "ml") return { name, qty: Math.max(1, Math.round(qty)), unit };
  const q = quarter(qty);
  return { name, qty: q, unit: unit === "cup" ? pluralUnit(unit, q) : unit }; // lb, oz, kg, l, cup, anything else measured
}
