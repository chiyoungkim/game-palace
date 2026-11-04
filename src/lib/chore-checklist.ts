export interface ChecklistItem {
  id: string;
  text: string;
  spaceId?: number | null;
  /** GPP this item is worth (int 0-500). Missing = inherit the chore's per-item value, then the house default. */
  points?: number;
}

export const MAX_ITEM_POINTS = 500;
/** A valid per-item value, or null when unset/invalid. */
export function cleanItemPoints(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_ITEM_POINTS ? n : null;
}

export const MAX_ITEMS = 100;
export const newItemId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);

/** One item per non-empty line; leading bullets/numbers are dropped. */
export function linesToItems(text: string, spaceId?: number | null): ChecklistItem[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
    .map((t) => ({ id: newItemId(), text: t.slice(0, 200), ...(spaceId ? { spaceId } : {}) }));
}

/** Validate untrusted checklist JSON: keep well-formed items, cap size, make ids unique. */
export function normalizeChecklist(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: ChecklistItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as { id?: unknown; text?: unknown; spaceId?: unknown; points?: unknown };
    const text = typeof o.text === "string" ? o.text.trim().slice(0, 200) : "";
    if (!text) continue;
    let id = typeof o.id === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(o.id) ? o.id : newItemId();
    while (seen.has(id)) id = newItemId();
    seen.add(id);
    const spaceId = typeof o.spaceId === "number" && Number.isInteger(o.spaceId) && o.spaceId > 0 ? o.spaceId : null;
    const points = cleanItemPoints(o.points);
    out.push({ id, text, ...(spaceId ? { spaceId } : {}), ...(points != null ? { points } : {}) });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

export function progressOf(items: ChecklistItem[], doneIds: Iterable<string>): { done: number; total: number } {
  const done = new Set(doneIds);
  return { done: items.filter((i) => done.has(i.id)).length, total: items.length };
}

/** "Apply to several spaces", variant (a): one chore whose checklist has an item per space (crossed with typed items). */
export function itemsPerSpace(base: ChecklistItem[], spaces: { id: number; name: string }[]): ChecklistItem[] {
  if (base.length === 0) return spaces.map((s) => ({ id: newItemId(), text: s.name, spaceId: s.id }));
  return spaces.flatMap((s) => base.map((b) => ({ id: newItemId(), text: `${b.text} (${s.name})`, spaceId: s.id, ...(b.points != null ? { points: b.points } : {}) })));
}

/** Variant (b): separate chores per space, each copying the checklist with fresh item ids. */
export const copyChecklist = (base: ChecklistItem[], spaceId: number | null): ChecklistItem[] =>
  base.map((b) => ({ id: newItemId(), text: b.text, ...(spaceId ? { spaceId } : b.spaceId ? { spaceId: b.spaceId } : {}), ...(b.points != null ? { points: b.points } : {}) }));

/**
 * A chore that covers several rooms keeps its coverage in the checklist: every selected room has at least one item with
 * its spaceId. `repeat` crosses every room-less task item with every room ("Vacuum (Living room)"), otherwise a room
 * that has no item yet gets one named after the room.
 */
export function withRoomItems(base: ChecklistItem[], rooms: { id: number; name: string }[], repeat: boolean): ChecklistItem[] {
  const ids = new Set(rooms.map((r) => r.id));
  const kept = base.filter((b) => !b.spaceId || ids.has(b.spaceId));
  if (repeat) {
    const tasks = kept.filter((b) => !b.spaceId);
    const spaced = kept.filter((b) => b.spaceId);
    if (tasks.length) {
      const crossed = rooms.flatMap((r) => tasks.map((t) => ({ id: newItemId(), text: `${t.text} (${r.name})`, spaceId: r.id, ...(t.points != null ? { points: t.points } : {}) })));
      return [...crossed, ...spaced.filter((sp) => !crossed.some((c) => c.spaceId === sp.spaceId && c.text.toLowerCase() === sp.text.toLowerCase()))];
    }
  }
  const out = [...kept];
  for (const r of rooms) if (!out.some((i) => i.spaceId === r.id)) out.push({ id: newItemId(), text: r.name, spaceId: r.id });
  return out;
}

/** Rooms a chore covers: its room, or the distinct rooms its checklist items point at. */
export function coveredRoomIds(roomId: number | null, checklist: ChecklistItem[]): number[] {
  if (roomId) return [roomId];
  return [...new Set(checklist.map((i) => i.spaceId).filter((x): x is number => !!x))];
}
