"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { ensureSettings } from "@/lib/data";
import { checkbox, idField, localDate, optInt, optStr, parseForm, reqStr, requireAdmin, type ActionState } from "@/lib/forms";
import { AISLES, guessAisle, parseIngredientLine, parseIngredients } from "@/lib/ingredients";
import { regenerateGroceryList } from "@/lib/kitchen-data";
import { mondayOf } from "@/lib/meals";

const refresh = () => revalidatePath("/", "layout");
const aisle = z.enum(AISLES).catch("other");
const weekField = z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid week")).transform(mondayOf);

// ---- Recipes ----
const recipeForm = z.object({
  id: idField,
  name: reqStr("Name").pipe(z.string().max(120)),
  servings: z.preprocess((v) => Number(v), z.number().int().min(1).max(100)).catch(4),
  ingredients: z.preprocess((v) => (typeof v === "string" ? v : ""), z.string().max(8000)),
  aisles: z.preprocess((v) => [v ?? []].flat().map(String), z.array(z.string())),
  instructions: optStr,
  link: optStr,
  tags: optStr,
});

export async function saveRecipe(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(recipeForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  if (d.link && !/^https?:\/\//i.test(d.link)) return { error: "Link must start with http:// or https://" };
  // The form posts one aisle per ingredient line (in order); keep any edited aisle.
  const ingredients = parseIngredients(d.ingredients).map((p, k) => {
    const chosen = AISLES.find((x) => x === d.aisles[k]);
    return { ...p, aisle: chosen ?? p.aisle };
  });
  const values = {
    name: d.name,
    servings: d.servings,
    ingredients,
    instructions: d.instructions?.slice(0, 20000) ?? null,
    link: d.link,
    tags: (d.tags ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 12),
  };
  const db = await getDb();
  let id = d.id;
  if (id) await db.update(schema.recipes).set(values).where(eq(schema.recipes.id, id));
  else id = (await db.insert(schema.recipes).values(values).returning({ id: schema.recipes.id }))[0].id;
  refresh();
  return { ok: true, message: "Recipe saved.", data: { id } };
}

export async function deleteRecipe(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.recipes).where(eq(schema.recipes.id, parsed.data.id as number));
  refresh();
}

/** Previews how the ingredient lines will be read (used by the recipe form). */
export async function previewIngredients(text: string) {
  await requireAdmin();
  return parseIngredients(String(text).slice(0, 8000));
}

// ---- Meal plan ----
const entryForm = z.object({
  id: idField,
  date: localDate.refine((v) => v != null, "Pick a day"),
  slot: z.enum(["breakfast", "lunch", "dinner", "snack", "other"]),
  recipeId: idField,
  freeText: optStr,
  servings: optInt,
  notes: optStr,
});

export async function saveMealEntry(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(entryForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const d = parsed.data;
  if (!d.recipeId && !d.freeText) return { error: "Choose a recipe or type what you're making." };
  if (d.servings != null && (d.servings < 1 || d.servings > 100)) return { error: "Servings must be between 1 and 100." };
  const db = await getDb();
  if (d.recipeId) {
    const r = (await db.select({ id: schema.recipes.id }).from(schema.recipes).where(eq(schema.recipes.id, d.recipeId)))[0];
    if (!r) return { error: "Recipe not found." };
  }
  const v = { date: d.date as string, slot: d.slot, recipeId: d.recipeId, freeText: d.recipeId ? null : d.freeText?.slice(0, 160) ?? null, servings: d.servings, notes: d.notes?.slice(0, 300) ?? null };
  if (d.id) await db.update(schema.mealPlanEntries).set(v).where(eq(schema.mealPlanEntries.id, d.id));
  else await db.insert(schema.mealPlanEntries).values(v);
  refresh();
  return { ok: true, message: "Meal added." };
}

export async function deleteMealEntry(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.mealPlanEntries).where(eq(schema.mealPlanEntries.id, parsed.data.id as number));
  refresh();
}

// ---- Groceries ----
const genForm = z.object({ weekStart: weekField, includeNearby: checkbox, includeRsvp: checkbox });

export async function generateGroceryList(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(genForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const r = await regenerateGroceryList(parsed.data.weekStart, { includeNearby: parsed.data.includeNearby, includeRsvp: parsed.data.includeRsvp });
  refresh();
  return { ok: true, message: `List updated: ${r.inserted} added, ${r.updated} refreshed, ${r.removed} removed.` };
}

async function listFor(weekStart: string) {
  const db = await getDb();
  const l = (await db.select().from(schema.groceryLists).where(eq(schema.groceryLists.weekStart, weekStart)))[0];
  if (l) return l;
  return (await db.insert(schema.groceryLists).values({ weekStart }).returning())[0];
}

export async function toggleGroceryItem(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null), checked: checkbox }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.update(schema.groceryItems).set({ checked: parsed.data.checked }).where(eq(schema.groceryItems.id, parsed.data.id as number));
  refresh();
}

const manualForm = z.object({ weekStart: weekField, line: reqStr("Item").pipe(z.string().max(120)), aisle: z.string().optional() });

export async function addManualGroceryItem(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(manualForm, fd);
  if (!parsed.ok) return { error: parsed.error };
  const p = parseIngredientLine(parsed.data.line);
  if (!p) return { error: "Type an item, like 2 lb apples." };
  const list = await listFor(parsed.data.weekStart);
  const a = parsed.data.aisle && parsed.data.aisle !== "auto" ? aisle.parse(parsed.data.aisle) : p.aisle;
  const db = await getDb();
  await db.insert(schema.groceryItems).values({ listId: list.id, name: p.name, qty: p.qty, unit: p.unit, aisle: a ?? guessAisle(p.name), manual: true, sources: ["Added by hand"] });
  refresh();
  return { ok: true, message: "Added." };
}

export async function deleteGroceryItem(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ id: idField.refine((v) => v != null) }), fd);
  if (!parsed.ok) return;
  const db = await getDb();
  await db.delete(schema.groceryItems).where(eq(schema.groceryItems.id, parsed.data.id as number));
  refresh();
}

export async function clearCheckedGroceries(fd: FormData) {
  await requireAdmin();
  const parsed = parseForm(z.object({ weekStart: weekField }), fd);
  if (!parsed.ok) return;
  const list = await listFor(parsed.data.weekStart);
  const db = await getDb();
  await db.delete(schema.groceryItems).where(and(eq(schema.groceryItems.listId, list.id), eq(schema.groceryItems.checked, true)));
  refresh();
}

/** Staples editor: one per line, e.g. "1 gallon milk | weekly" (weekly is the default; use "biweekly" for every other week). */
export async function saveStaples(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ staples: z.preprocess((v) => (typeof v === "string" ? v : ""), z.string().max(4000)) }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const staples = parsed.data.staples.split(/\r?\n/).flatMap((raw) => {
    const [line, freq] = raw.split("|");
    const p = parseIngredientLine(line ?? "");
    if (!p) return [];
    return [{ name: p.name, qty: p.qty, unit: p.unit, aisle: p.aisle as string, frequency: /bi/i.test(freq ?? "") ? ("biweekly" as const) : ("weekly" as const) }];
  });
  const s = await ensureSettings();
  const db = await getDb();
  await db.update(schema.settings).set({ staples }).where(eq(schema.settings.id, s.id));
  refresh();
  return { ok: true, message: `${staples.length} staple${staples.length === 1 ? "" : "s"} saved.` };
}

/** Optional: one-off "Grocery run" chore on a chosen day. */
export async function addGroceryRunChore(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const parsed = parseForm(z.object({ date: localDate.refine((v) => v != null, "Pick a day") }), fd);
  if (!parsed.ok) return { error: parsed.error };
  const db = await getDb();
  await db.insert(schema.chores).values({ title: "Grocery run", category: "other", scheduleType: "one_off", dueDate: parsed.data.date as string, description: "From the Kitchen grocery list." });
  refresh();
  return { ok: true, message: "Added to chores." };
}
