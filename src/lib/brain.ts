import { and, arrayContains, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { GuideVisibility } from "./guide";

export type NoteRow = Pick<typeof schema.brainNotes.$inferSelect, "id" | "title" | "body" | "tags" | "visibility" | "pinned" | "createdById" | "createdAt" | "updatedAt" | "archivedAt">;

/** Every column except the generated search vector (never sent to the app). */
const t = schema.brainNotes;
export const NOTE_COLS = { id: t.id, title: t.title, body: t.body, tags: t.tags, visibility: t.visibility, pinned: t.pinned, createdById: t.createdById, createdAt: t.createdAt, updatedAt: t.updatedAt, archivedAt: t.archivedAt };

export const MAX_BODY = 20_000;
export const MAX_TITLE = 160;
export const MAX_TAGS = 12;
export const MAX_TAG_LEN = 32;

export const VISIBILITY_LABEL: Record<GuideVisibility, string> = {
  admins_only: "Only admins",
  staying_guests: "Guests staying now",
  everyone_signed_in: "Everyone signed in",
};
export const VISIBILITIES: GuideVisibility[] = ["admins_only", "staying_guests", "everyone_signed_in"];
export const isVisibility = (v: unknown): v is GuideVisibility => typeof v === "string" && (VISIBILITIES as string[]).includes(v);

/** Postgres text cannot hold a NUL byte; strip those and control characters (keeping tab/newline) from anything a person types. */
export const cleanText = (s: unknown, max: number): string => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").slice(0, max);

/** "#Wi-Fi Tips" -> "wi-fi-tips". Lower-case, no spaces, letters/digits/_-/. only, at most 32 characters. */
export function normalizeTag(raw: string): string {
  return cleanText(raw, 100).trim().replace(/^#+/, "").toLowerCase().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_\-/.]/gu, "").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, MAX_TAG_LEN);
}
/** Accepts an array or a comma/space separated string; unique, non-empty, at most 12. */
export function normalizeTags(raw: string[] | string | null | undefined): string[] {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,\n]+/);
  const out: string[] = [];
  for (const r of list) {
    const tag = normalizeTag(r);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Escape LIKE wildcards so a person's text is only ever matched literally. */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export interface NoteQuery {
  /** free text: Postgres websearch_to_tsquery, plus a literal (escaped) substring match so partial words still find things */
  q?: string;
  tags?: string[];
  /** exact visibility filter */
  visibility?: GuideVisibility | null;
  /** audience limit (a viewer's allowed visibilities). Omit only for admin screens. */
  allowed?: GuideVisibility[];
  archived?: "no" | "only" | "any";
  pinnedOnly?: boolean;
  untagged?: boolean;
  /** anything that is not admins_only */
  shared?: boolean;
  ids?: number[];
  limit?: number;
  offset?: number;
}

export const MAX_QUERY = 200;

/** The one place note filters are built. Free text only ever reaches Postgres as bound parameters. */
export async function queryNotes(qy: NoteQuery): Promise<NoteRow[]> {
  const db = await getDb();
  const where: (SQL | undefined)[] = [];
  const q = cleanText(qy.q, MAX_QUERY).trim();
  let rank: SQL | null = null;
  if (q) {
    const tsq = sql`websearch_to_tsquery('english', ${q})`;
    const like = `%${escapeLike(q)}%`;
    const squashed = q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const matches = [
      sql`${t.search} @@ ${tsq}`,
      sql`(coalesce(${t.title}, '') || ' ' || ${t.body} || ' ' || brain_tags_text(${t.tags})) ilike ${like}`,
      // "wifi" finds "Wi-Fi", "doorcode" finds "door code"
      ...(squashed.length >= 3 ? [sql`regexp_replace(lower(coalesce(${t.title}, '') || ' ' || ${t.body} || ' ' || brain_tags_text(${t.tags})), '[^[:alnum:]]+', '', 'g') like ${`%${escapeLike(squashed)}%`}`] : []),
    ];
    where.push(or(...matches));
    rank = sql`ts_rank(${t.search}, ${tsq})`;
  }
  const tags = normalizeTags(qy.tags ?? []);
  if (tags.length) where.push(arrayContains(t.tags, tags));
  if (qy.untagged) where.push(sql`cardinality(${t.tags}) = 0`);
  if (qy.visibility) where.push(eq(t.visibility, qy.visibility));
  if (qy.shared) where.push(ne(t.visibility, "admins_only"));
  if (qy.allowed) where.push(qy.allowed.length ? inArray(t.visibility, qy.allowed) : sql`false`);
  if (qy.pinnedOnly) where.push(eq(t.pinned, true));
  if (qy.ids) where.push(qy.ids.length ? inArray(t.id, qy.ids) : sql`false`);
  const archived = qy.archived ?? "no";
  if (archived === "no") where.push(isNull(t.archivedAt));
  if (archived === "only") where.push(isNotNull(t.archivedAt));
  const order = [...(rank ? [desc(rank)] : []), desc(t.pinned), desc(t.updatedAt), desc(t.id)];
  return db.select(NOTE_COLS).from(t).where(and(...where)).orderBy(...order).limit(Math.min(Math.max(qy.limit ?? 100, 1), 500)).offset(Math.max(qy.offset ?? 0, 0));
}

export async function getNote(id: number): Promise<NoteRow | null> {
  const db = await getDb();
  return (await db.select(NOTE_COLS).from(t).where(eq(t.id, id)))[0] ?? null;
}

export interface NoteInput { title?: string | null; body: string; tags?: string[] | string; visibility?: GuideVisibility; pinned?: boolean }

export async function createNote(input: NoteInput, createdById: number | null): Promise<NoteRow> {
  const body = cleanText(input.body, MAX_BODY).trim();
  if (!body) throw new Error("A note needs some text.");
  const db = await getDb();
  const [row] = await db.insert(t).values({ title: cleanText(input.title, MAX_TITLE).trim() || null, body, tags: normalizeTags(input.tags), visibility: input.visibility ?? "admins_only", pinned: !!input.pinned, createdById }).returning(NOTE_COLS);
  return row;
}

export async function updateNote(id: number, patch: Partial<NoteInput> & { archived?: boolean }): Promise<NoteRow | null> {
  const set: Partial<typeof t.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = cleanText(patch.title, MAX_TITLE).trim() || null;
  if (patch.body !== undefined) {
    const body = cleanText(patch.body, MAX_BODY).trim();
    if (!body) throw new Error("A note needs some text.");
    set.body = body;
  }
  if (patch.tags !== undefined) set.tags = normalizeTags(patch.tags);
  if (patch.visibility !== undefined) set.visibility = patch.visibility;
  if (patch.pinned !== undefined) set.pinned = patch.pinned;
  if (patch.archived !== undefined) set.archivedAt = patch.archived ? new Date() : null;
  const db = await getDb();
  return (await db.update(t).set(set).where(eq(t.id, id)).returning(NOTE_COLS))[0] ?? null;
}

export async function deleteNotes(ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const db = await getDb();
  return (await db.delete(t).where(inArray(t.id, ids)).returning({ id: t.id })).length;
}

export type BulkOp =
  | { op: "add_tag"; tag: string }
  | { op: "remove_tag"; tag: string }
  | { op: "visibility"; visibility: GuideVisibility }
  | { op: "archive" }
  | { op: "restore" }
  | { op: "pin"; pinned: boolean };

/** Apply one change to many notes in a single statement. Returns how many notes changed. */
export async function bulkUpdate(ids: number[], op: BulkOp): Promise<number> {
  if (!ids.length) return 0;
  const db = await getDb();
  const now = new Date();
  const where = inArray(t.id, ids);
  if (op.op === "add_tag" || op.op === "remove_tag") {
    const tag = normalizeTag(op.tag);
    if (!tag) throw new Error("That tag is empty.");
    const rows = await db.select({ id: t.id, tags: t.tags }).from(t).where(where);
    let n = 0;
    for (const r of rows) {
      const has = r.tags.includes(tag);
      if (op.op === "add_tag" ? has : !has) continue;
      const next = op.op === "add_tag" ? normalizeTags([...r.tags, tag]) : r.tags.filter((x) => x !== tag);
      await db.update(t).set({ tags: next, updatedAt: now }).where(eq(t.id, r.id));
      n++;
    }
    return n;
  }
  const set: Partial<typeof t.$inferInsert> = { updatedAt: now };
  if (op.op === "visibility") set.visibility = op.visibility;
  else if (op.op === "archive") set.archivedAt = now;
  else if (op.op === "restore") set.archivedAt = null;
  else set.pinned = op.pinned;
  return (await db.update(t).set(set).where(where).returning({ id: t.id })).length;
}

/** Tags in use (live notes), most used first: powers autocomplete, the tag chips and the AI "existing tags first" rule. */
export async function tagCounts(limit = 200): Promise<{ tag: string; n: number }[]> {
  const db = await getDb();
  const r = await db.execute(sql`select tag, count(*)::int as n from ${t}, unnest(${t.tags}) as tag where ${t.archivedAt} is null group by tag order by n desc, tag asc limit ${limit}`);
  const rows = ((r as unknown as { rows?: { tag: string; n: number }[] }).rows ?? (r as unknown as { tag: string; n: number }[]));
  return rows.map((x) => ({ tag: x.tag, n: Number(x.n) }));
}

export async function noteCounts(): Promise<{ all: number; untagged: number; shared: number; pinned: number; archived: number }> {
  const db = await getDb();
  const [r] = await db.select({
    all: sql<number>`count(*) filter (where ${t.archivedAt} is null)::int`,
    untagged: sql<number>`count(*) filter (where ${t.archivedAt} is null and cardinality(${t.tags}) = 0)::int`,
    shared: sql<number>`count(*) filter (where ${t.archivedAt} is null and ${t.visibility} <> 'admins_only')::int`,
    pinned: sql<number>`count(*) filter (where ${t.archivedAt} is null and ${t.pinned})::int`,
    archived: sql<number>`count(*) filter (where ${t.archivedAt} is not null)::int`,
  }).from(t);
  return r;
}

/* ---------------- tabs (saved filters, shared by every admin) ---------------- */

export const BUILTIN_TABS = [
  { id: "all", label: "All" },
  { id: "untagged", label: "Untagged" },
  { id: "shared", label: "Shared" },
  { id: "pinned", label: "Pinned" },
  { id: "archived", label: "Archived" },
] as const;
export type BuiltinTab = (typeof BUILTIN_TABS)[number]["id"];

export type SavedTab = typeof schema.brainTabs.$inferSelect;

export async function listTabs(): Promise<SavedTab[]> {
  const db = await getDb();
  return db.select().from(schema.brainTabs).orderBy(schema.brainTabs.sortOrder, schema.brainTabs.id);
}

/** Turn the selected tab + typed filters into a NoteQuery. `tab` is a built-in id or "t<id>" for a saved tab. */
export function tabQuery(tab: string, saved: SavedTab[], typed: { q?: string; tags?: string[] }): NoteQuery {
  const base: NoteQuery = { q: typed.q, tags: typed.tags };
  switch (tab) {
    case "untagged": return { ...base, untagged: true };
    case "shared": return { ...base, shared: true };
    case "pinned": return { ...base, pinnedOnly: true };
    case "archived": return { ...base, archived: "only" };
  }
  const m = /^t(\d+)$/.exec(tab);
  const st = m ? saved.find((s) => s.id === Number(m[1])) : undefined;
  if (st) return { q: [st.query, typed.q].filter(Boolean).join(" "), tags: [...new Set([...st.tags, ...(typed.tags ?? [])])], visibility: st.visibility ?? undefined };
  return base;
}

export async function addTab(input: { name: string; query?: string; tags?: string[]; visibility?: GuideVisibility | null }): Promise<SavedTab> {
  const name = cleanText(input.name, 40).trim();
  if (!name) throw new Error("Give the tab a name.");
  const db = await getDb();
  const last = (await db.select({ s: schema.brainTabs.sortOrder }).from(schema.brainTabs)).reduce((m, r) => Math.max(m, r.s), 0);
  const [row] = await db.insert(schema.brainTabs).values({ name, query: cleanText(input.query, MAX_QUERY).trim(), tags: normalizeTags(input.tags ?? []), visibility: input.visibility ?? null, sortOrder: last + 1 }).returning();
  return row;
}

export async function removeTab(id: number): Promise<void> {
  const db = await getDb();
  await db.delete(schema.brainTabs).where(eq(schema.brainTabs.id, id));
}
