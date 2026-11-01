/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF, BOM). */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

export interface CollectionRow {
  bggId: number | null;
  name: string;
  minPlayers: number | null;
  maxPlayers: number | null;
  playTimeMinutes: number | null;
  complexity: number | null;
  own: boolean;
  expansion: boolean;
}

const num = (v: string | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};
const int = (v: string | undefined) => {
  const n = num(v);
  return n == null ? null : Math.round(n);
};

/** Parse a BoardGameGeek collection CSV export by header name; tolerant of missing columns. */
export function parseCollection(text: string): { rows: CollectionRow[]; error?: string } {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], error: "That file is empty." };
  const header = table[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const nameCol = col("objectname");
  if (nameCol < 0) return { rows: [], error: "This doesn't look like a BoardGameGeek collection export (no “objectname” column)." };
  const get = (r: string[], name: string) => {
    const i = col(name);
    return i >= 0 ? r[i] : undefined;
  };
  const rows: CollectionRow[] = [];
  for (const r of table.slice(1)) {
    const name = (r[nameCol] ?? "").trim();
    if (!name) continue;
    const weight = num(get(r, "avgweight")) ?? num(get(r, "weight"));
    const type = `${get(r, "itemtype") ?? ""} ${get(r, "subtype") ?? ""}`.toLowerCase();
    rows.push({
      bggId: int(get(r, "objectid")),
      name,
      minPlayers: int(get(r, "minplayers")),
      maxPlayers: int(get(r, "maxplayers")),
      playTimeMinutes: int(get(r, "playingtime")) ?? int(get(r, "maxplaytime")) ?? int(get(r, "minplaytime")),
      complexity: weight == null ? null : Math.round(Math.min(5, Math.max(1, weight)) * 100) / 100,
      own: col("own") < 0 ? true : (get(r, "own") ?? "").trim() === "1",
      expansion: type.includes("expansion"),
    });
  }
  return { rows };
}

export function filterRows(rows: CollectionRow[], opts: { includeUnowned?: boolean; includeExpansions?: boolean }): CollectionRow[] {
  return rows.filter((r) => (opts.includeUnowned || r.own) && (opts.includeExpansions || !r.expansion));
}

export interface ExistingGame {
  bggId: number | null;
  name: string;
}

/** True when an existing game has the same bggId or the same name (case-insensitive). */
export function isDuplicate(row: { bggId: number | null; name: string }, existing: ExistingGame[]): boolean {
  const n = row.name.trim().toLowerCase();
  return existing.some((g) => (row.bggId != null && g.bggId === row.bggId) || g.name.trim().toLowerCase() === n);
}
