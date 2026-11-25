import { getTableName, is, sql } from "drizzle-orm";
import { getTableConfig, PgTable, type AnyPgColumn } from "drizzle-orm/pg-core";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Db } from "@/db";
import { schema } from "@/db";
import journal from "../../drizzle/meta/_journal.json";
import { decryptBytes, encryptBytes, isEncrypted } from "./crypto";

/** Tables that are never part of a backup document (metadata about the backups themselves). */
export const EXCLUDED_TABLES = new Set(["backups", "oauth_codes", "oauth_tokens", "applet_data", "chat_conversations", "chat_messages", "chat_actions", "ai_usage"]); // live credentials and people's private tool data (including their assistant chats) are never copied into backups (an admin can download a backup)

/** Keys of generated columns (e.g. the brain_notes search vector): Postgres rebuilds them, so they are neither exported nor inserted. */
function generatedKeys(table: PgTable): Set<string> {
  const cols = table as unknown as Record<string, AnyPgColumn>;
  return new Set(Object.keys(cols).filter((k) => (cols[k] as { generated?: unknown } | undefined)?.generated != null));
}

export const latestSchemaVersion = (): string => (journal.entries[journal.entries.length - 1] as { tag: string }).tag;
export const schemaVersionIndex = (tag: string): number => journal.entries.findIndex((e) => (e as { tag: string }).tag === tag);

export interface TableInfo {
  name: string;
  table: PgTable;
  /** columns that reference the same table (inserted as null first, then updated) */
  selfRefs: { column: AnyPgColumn; key: string }[];
  deps: string[];
}

function allTables(): PgTable[] {
  return (Object.values(schema) as unknown[]).filter((x): x is PgTable => is(x, PgTable));
}

/** Every app table with FK dependencies, in an insert-safe (parents first) order. Self references are handled separately. */
export function orderedTables(opts: { includeExcluded?: boolean } = {}): TableInfo[] {
  const infos = new Map<string, TableInfo>();
  const keyOf = (t: PgTable, col: AnyPgColumn): string => {
    const cols = (t as unknown as Record<string, AnyPgColumn>);
    return Object.keys(cols).find((k) => cols[k] === col || (cols[k] as AnyPgColumn)?.name === col.name) ?? col.name;
  };
  for (const t of allTables()) {
    const cfg = getTableConfig(t);
    if (!opts.includeExcluded && EXCLUDED_TABLES.has(cfg.name)) continue;
    const selfRefs: TableInfo["selfRefs"] = [];
    const deps = new Set<string>();
    for (const fk of cfg.foreignKeys) {
      const ref = fk.reference();
      const foreign = getTableName(ref.foreignTable);
      if (foreign === cfg.name) for (const c of ref.columns) selfRefs.push({ column: c, key: keyOf(t, c) });
      else deps.add(foreign);
    }
    infos.set(cfg.name, { name: cfg.name, table: t, selfRefs, deps: [...deps] });
  }
  const out: TableInfo[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (name: string) => {
    if (done.has(name)) return;
    if (visiting.has(name)) throw new Error(`Foreign key cycle through ${name}; backups need a special case`);
    const info = infos.get(name);
    if (!info) return; // dependency on an excluded table
    visiting.add(name);
    for (const d of info.deps) visit(d);
    visiting.delete(name);
    done.add(name);
    out.push(info);
  };
  for (const n of [...infos.keys()].sort()) visit(n);
  return out;
}

export interface BackupDocument {
  format: "game-palace-backup";
  schemaVersion: string;
  createdAt: string;
  rowCounts: Record<string, number>;
  tables: Record<string, Record<string, unknown>[]>;
}

/** Read every table into one JSON-able document. Dates become ISO strings. */
export async function exportDatabase(db: Db, now: Date = new Date()): Promise<BackupDocument> {
  const tables: BackupDocument["tables"] = {};
  const rowCounts: Record<string, number> = {};
  for (const info of orderedTables()) {
    const skip = generatedKeys(info.table);
    const rows = ((await db.select().from(info.table)) as Record<string, unknown>[]).map((r) => (skip.size ? Object.fromEntries(Object.entries(r).filter(([k]) => !skip.has(k))) : r));
    tables[info.name] = JSON.parse(JSON.stringify(rows));
    rowCounts[info.name] = rows.length;
  }
  return { format: "game-palace-backup", schemaVersion: latestSchemaVersion(), createdAt: now.toISOString(), rowCounts, tables };
}

/** Turn JSON values back into what drizzle expects for each column (timestamps become Dates). */
export function reviveRow(info: TableInfo, row: Record<string, unknown>): Record<string, unknown> {
  const cols = info.table as unknown as Record<string, AnyPgColumn>;
  const out: Record<string, unknown> = {};
  const skip = generatedKeys(info.table);
  for (const [k, v] of Object.entries(row)) {
    if (skip.has(k)) continue;
    const col = cols[k];
    out[k] = col && col.dataType === "date" && typeof v === "string" ? new Date(v) : v;
  }
  return out;
}

export const packBackup = (doc: BackupDocument, key: Buffer): { gz: Buffer; encrypted: Buffer } => {
  const gz = gzipSync(Buffer.from(JSON.stringify(doc), "utf8"));
  return { gz, encrypted: encryptBytes(gz, key) };
};

/** Accepts encrypted (.enc), gzipped (.gz) or plain JSON bytes. */
export function unpackBackup(bytes: Buffer, key?: Buffer): BackupDocument {
  let b = bytes;
  if (isEncrypted(b)) {
    if (!key) throw new Error("This file is encrypted. Provide BACKUP_ENCRYPTION_KEY (use --decrypt).");
    b = decryptBytes(b, key);
  }
  if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  const doc = JSON.parse(b.toString("utf8")) as BackupDocument;
  if (doc.format !== "game-palace-backup" || !doc.tables) throw new Error("This is not a Game Palace backup file");
  return doc;
}

export async function appRowCount(db: Db): Promise<number> {
  let n = 0;
  for (const info of orderedTables()) {
    const r = await db.execute(sql.raw(`select count(*)::int as n from "${info.name}"`));
    const rows = ((r as unknown as { rows?: { n: number }[] }).rows ?? (r as unknown as { n: number }[]));
    n += Number(rows[0]?.n ?? 0);
  }
  return n;
}

/**
 * Insert a backup document into a database that already has the right schema. Refuses when any table has rows
 * unless `force` (which empties them first). Self-referencing columns are filled in a second pass; sequences are reset.
 */
export async function restoreInto(db: Db, doc: BackupDocument, opts: { force?: boolean } = {}): Promise<Record<string, number>> {
  const infos = orderedTables();
  const existing = await appRowCount(db);
  if (existing > 0) {
    if (!opts.force) throw new Error(`The target database already has ${existing} rows. Restore only into an empty database, or pass --force to wipe it first.`);
    await db.execute(sql.raw(`truncate ${infos.map((i) => `"${i.name}"`).join(", ")} restart identity cascade`));
  }
  const restored: Record<string, number> = {};
  for (const info of infos) {
    const rows = (doc.tables[info.name] ?? []).map((r) => reviveRow(info, r));
    restored[info.name] = rows.length;
    if (rows.length === 0) continue;
    const pending: { id: unknown; patch: Record<string, unknown> }[] = [];
    const prepared = rows.map((r) => {
      if (info.selfRefs.length === 0) return r;
      const copy = { ...r };
      const patch: Record<string, unknown> = {};
      for (const sr of info.selfRefs) if (copy[sr.key] != null) { patch[sr.key] = copy[sr.key]; copy[sr.key] = null; }
      if (Object.keys(patch).length) pending.push({ id: copy.id, patch });
      return copy;
    });
    for (let i = 0; i < prepared.length; i += 100) await db.insert(info.table).values(prepared.slice(i, i + 100) as never);
    const idCol = (info.table as unknown as Record<string, AnyPgColumn>).id;
    for (const p of pending) {
      const sets = Object.keys(p.patch).map((k) => sql`${sql.identifier((info.table as unknown as Record<string, AnyPgColumn>)[k].name)} = ${p.patch[k] as never}`);
      await db.execute(sql`update ${sql.identifier(info.name)} set ${sql.join(sets, sql`, `)} where ${sql.identifier(idCol.name)} = ${p.id as never}`);
    }
  }
  // reset serial sequences
  for (const info of infos) {
    const idCol = (info.table as unknown as Record<string, AnyPgColumn>).id;
    if (!idCol || idCol.dataType !== "number") continue;
    await db.execute(sql.raw(`select setval(pg_get_serial_sequence('"${info.name}"', 'id'), coalesce((select max(id) from "${info.name}"), 1), (select count(*) > 0 from "${info.name}"))`));
  }
  return restored;
}

// ---- retention ----
export interface BackupMeta {
  id: number;
  createdAt: Date;
  status: string;
}
export const RETENTION = { daily: 14, weekly: 8, monthly: 12 } as const;

/**
 * Keep the newest backup of each of the last 14 days, of each of the last 8 Sundays and of each of the last 12 first-of-the-months
 * (all UTC). Returns ids to keep and ids to prune. Failed rows are kept for 30 days for information.
 */
export function selectBackupsToKeep(all: BackupMeta[], now: Date = new Date()): { keep: number[]; prune: number[] } {
  const ok = all.filter((b) => b.status === "ok").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const dayOf = (d: Date) => d.toISOString().slice(0, 10);
  const newestPerDay = new Map<string, BackupMeta>();
  for (const b of ok) if (!newestPerDay.has(dayOf(b.createdAt))) newestPerDay.set(dayOf(b.createdAt), b);
  const days = [...newestPerDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const keep = new Set<number>();
  days.slice(0, RETENTION.daily).forEach(([, b]) => keep.add(b.id));
  days.filter(([d]) => new Date(d + "T00:00:00Z").getUTCDay() === 0).slice(0, RETENTION.weekly).forEach(([, b]) => keep.add(b.id));
  days.filter(([d]) => d.endsWith("-01")).slice(0, RETENTION.monthly).forEach(([, b]) => keep.add(b.id));
  const prune = ok.filter((b) => !keep.has(b.id)).map((b) => b.id);
  const cutoff = now.getTime() - 30 * 86400_000;
  for (const b of all) if (b.status !== "ok" && b.createdAt.getTime() < cutoff) prune.push(b.id);
  return { keep: [...keep], prune };
}
