import type { BggResult } from "./bgg";

/**
 * The one list of fields that come from BoardGameGeek.
 *
 * To sync a new field in future: add a column to `games`, add its key to GameBggValues, and add ONE entry
 * to BGG_FIELDS below (how to read it from BGG, how to compare, how to show it). The refresh job, the
 * per-field locks, "Reset to BGG", "Fill details" and the diff list all work from this registry.
 *
 * Never put notes, location, condition, tags, available or kind here: those are the house's own data.
 */
export interface GameBggValues {
  name: string;
  yearPublished: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  playTimeMinutes: number | null;
  complexity: number | null;
  description: string | null;
  imageUrl: string | null;
  isExpansion: boolean;
  parentGameId: number | null;
}
export type BggFieldKey = keyof GameBggValues;

/** What a field needs to know about the library to read BGG's value (only parentGameId looks around). */
export interface RefreshCtx {
  /** the game being refreshed */
  gameId: number;
  /** library games by bgg id (id + whether that game is itself an expansion) */
  byBggId: Map<number, { id: number; isExpansion: boolean; parentGameId: number | null }>;
  /** the game already has expansions stacked behind it (so it cannot become an expansion itself) */
  hasChildren: boolean;
}

export interface BggFieldDef<K extends BggFieldKey = BggFieldKey> {
  key: K;
  label: string;
  /** "4 new images" / "2 complexity changes" */
  noun: [one: string, many: string];
  /** BGG's value, or undefined when BGG has nothing to say (then the field is left alone) */
  read(t: BggResult, ctx: RefreshCtx): GameBggValues[K] | undefined;
  same(a: GameBggValues[K], b: GameBggValues[K]): boolean;
  show(v: GameBggValues[K]): string;
}

const eqText = (a: string | null, b: string | null) => (a ?? "").trim() === (b ?? "").trim();
const eqNum = (a: number | null, b: number | null) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < 0.005);
const showText = (v: string | null) => (v == null || v === "" ? "(empty)" : v.length > 120 ? v.slice(0, 117) + "…" : v);
const showNum = (v: number | null) => (v == null ? "(empty)" : String(v));

function def<K extends BggFieldKey>(d: BggFieldDef<K>): BggFieldDef<K> {
  return d;
}

export const BGG_FIELDS: BggFieldDef[] = [
  def({ key: "name", label: "Name", noun: ["name change", "name changes"], read: (t) => t.name?.trim() || undefined, same: eqText, show: showText }),
  def({ key: "yearPublished", label: "Year", noun: ["year change", "year changes"], read: (t) => t.year, same: eqNum, show: showNum }),
  def({ key: "minPlayers", label: "Min players", noun: ["min-players change", "min-players changes"], read: (t) => t.minPlayers, same: eqNum, show: showNum }),
  def({ key: "maxPlayers", label: "Max players", noun: ["max-players change", "max-players changes"], read: (t) => t.maxPlayers, same: eqNum, show: showNum }),
  def({ key: "playTimeMinutes", label: "Play time", noun: ["play-time change", "play-time changes"], read: (t) => t.playTimeMinutes, same: eqNum, show: (v) => (v == null ? "(empty)" : `${v} min`) }),
  def({ key: "complexity", label: "Complexity", noun: ["complexity change", "complexity changes"], read: (t) => t.complexity, same: eqNum, show: showNum }),
  def({ key: "description", label: "Description", noun: ["description change", "description changes"], read: (t) => t.description?.trim() || undefined, same: eqText, show: showText }),
  def({ key: "imageUrl", label: "Image", noun: ["new image", "new images"], read: (t) => t.imageUrl?.trim() || undefined, same: eqText, show: showText }),
  def({
    key: "isExpansion",
    label: "Expansion?",
    noun: ["expansion flag change", "expansion flag changes"],
    // a base game that already has expansions stacked behind it can never be turned into an expansion
    read: (t, ctx) => (t.isExpansion === undefined || (t.isExpansion && ctx.hasChildren) ? undefined : t.isExpansion),
    same: (a, b) => a === b,
    show: (v) => (v ? "yes" : "no"),
  }),
  def({
    key: "parentGameId",
    label: "Base game",
    noun: ["base-game link", "base-game links"],
    // BGG's inbound expansion link, and only when that base is in the library (and is itself a base game)
    read: (t, ctx) => {
      if (!t.isExpansion || ctx.hasChildren) return undefined;
      for (const bid of t.baseBggIds ?? []) {
        const base = ctx.byBggId.get(bid);
        if (base && base.id !== ctx.gameId && !base.isExpansion && base.parentGameId == null) return base.id;
      }
      return undefined;
    },
    same: (a, b) => a === b,
    show: (v) => (v == null ? "(none)" : `game #${v}`),
  }),
];

export const BGG_FIELD_KEYS = BGG_FIELDS.map((f) => f.key);
export const fieldDef = (key: string) => BGG_FIELDS.find((f) => f.key === key);
export const isBggFieldKey = (key: string): key is BggFieldKey => BGG_FIELD_KEYS.includes(key as BggFieldKey);

/** The registry-owned slice of a game row. */
export const bggValuesOf = (g: { [K in BggFieldKey]?: GameBggValues[K] | undefined }): GameBggValues => ({
  name: g.name ?? "",
  yearPublished: g.yearPublished ?? null,
  minPlayers: g.minPlayers ?? null,
  maxPlayers: g.maxPlayers ?? null,
  playTimeMinutes: g.playTimeMinutes ?? null,
  complexity: g.complexity ?? null,
  description: g.description ?? null,
  imageUrl: g.imageUrl ?? null,
  isExpansion: g.isExpansion ?? false,
  parentGameId: g.parentGameId ?? null,
});

export interface FieldChange {
  field: BggFieldKey;
  label: string;
  from: string;
  to: string;
  /** raw value to write */
  value: GameBggValues[BggFieldKey];
}

export interface DiffResult {
  changes: FieldChange[];
  /** fields where BGG differs but the admin locked the value: left alone */
  skippedLocked: { field: BggFieldKey; label: string }[];
}

/** Compare a game with BGG. Locked fields are reported as skipped, never as changes. */
export function diffFromBgg(game: Parameters<typeof bggValuesOf>[0], t: BggResult, ctx: RefreshCtx, locked: readonly string[] = []): DiffResult {
  const cur = bggValuesOf(game);
  const out: DiffResult = { changes: [], skippedLocked: [] };
  for (const f of BGG_FIELDS) {
    const next = f.read(t, ctx);
    if (next === undefined) continue;
    const a = cur[f.key] as never;
    if (f.same(a, next as never)) continue;
    if (locked.includes(f.key)) out.skippedLocked.push({ field: f.key, label: f.label });
    else out.changes.push({ field: f.key, label: f.label, from: f.show(a), to: f.show(next as never), value: next });
  }
  return out;
}

/** Turn changes into a column patch. An expansion that gets a base is also flagged as an expansion. */
export function applyChanges(changes: Pick<FieldChange, "field" | "value">[]): Partial<GameBggValues> {
  const patch: Record<string, unknown> = {};
  for (const c of changes) patch[c.field] = c.value;
  if (patch.parentGameId != null) patch.isExpansion = true;
  return patch as Partial<GameBggValues>;
}

/** Fill-details / refresh must never write a locked field. */
export function omitLocked<T extends object>(patch: T, locked: readonly string[] | null | undefined): Partial<T> {
  const lock = new Set(locked ?? []);
  return Object.fromEntries(Object.entries(patch).filter(([k]) => !lock.has(k))) as Partial<T>;
}

/**
 * Saving the game form: any registry field whose value moved away from what was stored is now the admin's
 * own value, so it is locked. Only for games linked to BGG. Locks never disappear here (only "Reset to BGG" removes one).
 */
export function lockAfterEdit(before: Parameters<typeof bggValuesOf>[0] & { bggId: number | null; bggLockedFields: readonly string[] }, after: Parameters<typeof bggValuesOf>[0]): string[] {
  const locks = new Set(before.bggLockedFields);
  if (before.bggId == null) return [...locks];
  const a = bggValuesOf(before);
  const b = bggValuesOf(after);
  for (const f of BGG_FIELDS) if (!f.same(a[f.key] as never, b[f.key] as never)) locks.add(f.key);
  return [...locks];
}

/** Human summary: "Updated 6 games: 4 new images, 2 complexity changes · 1 skipped (locked)". */
export function summarizeCounts(updatedGames: number, byField: Record<string, number>, skippedLocked: number): string {
  const parts = BGG_FIELDS.filter((f) => (byField[f.key] ?? 0) > 0).sort((a, b) => byField[b.key] - byField[a.key]).map((f) => {
    const n = byField[f.key];
    return `${n} ${n === 1 ? f.noun[0] : f.noun[1]}`;
  });
  const head = updatedGames === 0 ? "No games needed updating" : `Updated ${updatedGames} game${updatedGames === 1 ? "" : "s"}${parts.length ? `: ${parts.join(", ")}` : ""}`;
  return skippedLocked > 0 ? `${head} · ${skippedLocked} skipped (locked)` : head;
}
