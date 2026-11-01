"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireAdmin } from "@/lib/forms";
import { bggFindByName, fetchBggThings, mergeMissing } from "@/lib/bgg";
import { omitLocked } from "@/lib/bgg-fields";
import { bggBaseOf, resolveParents, suggestExpansionLinks } from "@/lib/expansions";
import { filterRows, isDuplicate, parseCollection, type CollectionRow } from "@/lib/bggcsv";
import { checkbox, type ActionState } from "@/lib/forms";

export interface PreviewRow extends CollectionRow {
  duplicate: boolean;
  /** Suggested base game for an expansion: exact when it came from BGG data, otherwise a name match. */
  parent?: { name: string; bggId: number | null; exact: boolean };
}

const MAX_CSV = 3 * 1024 * 1024;

/** Step 1: parse an uploaded BGG collection CSV and return a preview (nothing is written). */
export async function previewBggCsv(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose the CSV file exported from your BoardGameGeek collection." };
  if (file.size > MAX_CSV) return { error: "That file is too large (3 MB max)." };
  const parsed = parseCollection(await file.text());
  if (parsed.error) return { error: parsed.error };
  const rows = filterRows(parsed.rows, { includeUnowned: checkbox.parse(fd.get("includeUnowned")), includeExpansions: checkbox.parse(fd.get("includeExpansions")) });
  const db = await getDb();
  const existing = await db.select({ bggId: schema.games.bggId, name: schema.games.name }).from(schema.games);
  const preview: PreviewRow[] = rows.map((r) => ({ ...r, duplicate: isDuplicate(r, existing) }));
  await suggestParents(preview);
  if (preview.length === 0) return { error: "No games matched. Try “include games I don't own” or “include expansions”." };
  return { ok: true, data: { rows: preview.slice(0, 1500) } };
}

/** Fill `parent` on expansion rows: exact via BGG data when BGG_API_TOKEN is set, else by name prefix. */
async function suggestParents(rows: PreviewRow[]) {
  const db = await getDb();
  const have = await db.select().from(schema.games);
  const bases = [
    ...have.filter((g) => !g.isExpansion).map((g) => ({ name: g.name, bggId: g.bggId })),
    ...rows.filter((r) => !r.expansion).map((r) => ({ name: r.name, bggId: r.bggId })),
  ];
  const token = process.env.BGG_API_TOKEN;
  const ids = rows.filter((r) => r.expansion && r.bggId != null).map((r) => r.bggId as number).slice(0, 100);
  if (token && ids.length) {
    try {
      const things = await fetchBggThings(ids, token);
      const known = new Set(bases.map((b) => b.bggId).filter((x): x is number => x != null));
      for (const r of rows) {
        if (!r.expansion || r.bggId == null) continue;
        const baseBgg = bggBaseOf((things.get(r.bggId)?.baseBggIds ?? []).map((id) => ({ id, inbound: true })), known);
        const base = baseBgg != null ? bases.find((b) => b.bggId === baseBgg) : undefined;
        if (base) r.parent = { name: base.name, bggId: base.bggId, exact: true };
      }
    } catch {
      // BGG unavailable: fall back to names below
    }
  }
  const pseudo = [
    ...bases.map((b, i) => ({ id: i + 1, name: b.name, parentGameId: null as number | null, isExpansion: false })),
    ...rows.filter((r) => r.expansion && !r.parent).map((r, i) => ({ id: -(i + 1), name: r.name, parentGameId: null as number | null, isExpansion: true })),
  ];
  const sug = suggestExpansionLinks(pseudo);
  const todo = rows.filter((r) => r.expansion && !r.parent);
  for (const sgg of sug) {
    if (sgg.gameId >= 0) continue;
    const row = todo[-sgg.gameId - 1];
    const base = bases[sgg.parentId - 1];
    if (row && base) row.parent = { name: base.name, bggId: base.bggId, exact: false };
  }
}

const rowSchema = z.object({
  expansion: z.boolean().default(false),
  parentBggId: z.number().int().positive().nullable().default(null),
  parentName: z.string().trim().max(200).nullable().default(null),
  bggId: z.number().int().positive().nullable(),
  name: z.string().trim().min(1).max(200),
  minPlayers: z.number().int().positive().nullable(),
  maxPlayers: z.number().int().positive().nullable(),
  playTimeMinutes: z.number().int().positive().nullable(),
  complexity: z.number().min(1).max(5).nullable(),
});

/** Step 2: import the rows the admin left ticked. Duplicates are re-checked server-side. */
export async function importBggRows(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  let raw: unknown[];
  try {
    raw = fd.getAll("row").map((v) => JSON.parse(String(v)));
  } catch {
    return { error: "Could not read the selected rows." };
  }
  if (raw.length === 0) return { error: "Tick at least one game to import." };
  if (raw.length > 1500) return { error: "Too many games at once (1500 max)." };
  const parsed = z.array(rowSchema).safeParse(raw);
  if (!parsed.success) return { error: "Some rows were invalid." };
  const db = await getDb();
  const existing = await db.select({ bggId: schema.games.bggId, name: schema.games.name }).from(schema.games);
  const fresh: typeof parsed.data = [];
  let skipped = 0;
  for (const r of parsed.data) {
    if (isDuplicate(r, [...existing, ...fresh.map((f) => ({ bggId: f.bggId, name: f.name }))])) skipped++;
    else fresh.push(r);
  }
  if (fresh.length) {
    const inserted = await db
      .insert(schema.games)
      .values(fresh.map((r) => ({ bggId: r.bggId, name: r.name, minPlayers: r.minPlayers, maxPlayers: r.maxPlayers, playTimeMinutes: r.playTimeMinutes, complexity: r.complexity, bggSync: r.bggId != null, isExpansion: r.expansion, kind: "board" as const, tags: [] as string[] })))
      .returning({ id: schema.games.id, bggId: schema.games.bggId, name: schema.games.name, isExpansion: schema.games.isExpansion });
    const everyone = [...(await db.select({ id: schema.games.id, bggId: schema.games.bggId, name: schema.games.name, isExpansion: schema.games.isExpansion }).from(schema.games))];
    const links = resolveParents(fresh.map((r, i) => ({ id: inserted[i].id, expansion: r.expansion, parentBggId: r.parentBggId, parentName: r.parentName })), everyone);
    for (const l of links) await db.update(schema.games).set({ parentGameId: l.parentId }).where(eq(schema.games.id, l.id));
  }
  revalidatePath("/", "layout");
  return { ok: true, message: `Imported ${fresh.length} game${fresh.length === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}` : ""}.` };
}

/** Paste a plain list of names, one per line. */
export async function importGameNames(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireAdmin();
  const names = String(fd.get("names") ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (names.length === 0) return { error: "Paste at least one game name." };
  if (names.length > 500) return { error: "500 names at a time, please." };
  if (names.some((n) => n.length > 200)) return { error: "A game name is too long (200 characters max)." };
  const db = await getDb();
  const existing = await db.select({ bggId: schema.games.bggId, name: schema.games.name }).from(schema.games);
  const seen = existing.map((g) => ({ bggId: g.bggId, name: g.name }));
  const fresh: string[] = [];
  for (const n of names) {
    if (isDuplicate({ bggId: null, name: n }, seen)) continue;
    seen.push({ bggId: null, name: n });
    fresh.push(n);
  }
  if (fresh.length) await db.insert(schema.games).values(fresh.map((name) => ({ name, kind: "board" as const, tags: [] as string[] })));
  revalidatePath("/", "layout");
  const skipped = names.length - fresh.length;
  return { ok: true, message: `Added ${fresh.length} game${fresh.length === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}` : ""}.` };
}

const BUDGET_MS = 45_000;
const NAME_LOOKUPS_PER_RUN = 10;

/** Admin action: fill missing details from the BGG API. Needs BGG_API_TOKEN. Never overwrites fields already set. */
export async function fillFromBgg(): Promise<ActionState> {
  await requireAdmin();
  const token = process.env.BGG_API_TOKEN;
  if (!token) return { error: "BGG_API_TOKEN is not set." };
  const started = Date.now();
  const db = await getDb();
  const games = await db.select().from(schema.games);
  const needs = (g: (typeof games)[number]) => g.minPlayers == null || g.maxPlayers == null || g.playTimeMinutes == null || g.complexity == null || !g.description?.trim() || !g.imageUrl?.trim();
  const todo = games.filter((g) => needs(g));
  if (todo.length === 0) return { ok: true, message: "Every game already has its details." };

  try {
    // Games without an id: exact-name search (polite: ~1 request/second, capped per run).
    let lookups = 0;
    const ids = new Map<number, number>(); // game id -> bgg id
    for (const g of todo) if (g.bggId) ids.set(g.id, g.bggId);
    for (const g of todo) {
      if (g.bggId || lookups >= NAME_LOOKUPS_PER_RUN || Date.now() - started > BUDGET_MS / 2) continue;
      if (lookups > 0) await new Promise((r) => setTimeout(r, 1100));
      lookups++;
      const id = await bggFindByName(g.name, token);
      if (id) {
        ids.set(g.id, id);
        await db.update(schema.games).set({ bggId: id, bggSync: true }).where(eq(schema.games.id, g.id));
      }
    }
    const things = await fetchBggThings([...ids.values()], token);
    let filled = 0;
    for (const g of todo) {
      const bid = ids.get(g.id);
      const t = bid ? things.get(bid) : undefined;
      if (!t) continue;
      // gaps only, and never a field the admin edited by hand (locked)
      const patch: Partial<typeof schema.games.$inferInsert> = omitLocked(mergeMissing(g, t), g.bggLockedFields);
      if (Object.keys(patch).length) {
        await db.update(schema.games).set(patch).where(eq(schema.games.id, g.id));
        filled++;
      }
    }
    revalidatePath("/", "layout");
    const left = todo.filter((g) => !g.bggId && !ids.has(g.id)).length;
    return { ok: true, message: `Filled details for ${filled} game${filled === 1 ? "" : "s"}.${left ? ` ${left} had no exact BGG match (or are queued for the next run).` : ""}` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "BoardGameGeek lookup failed." };
  }
}
