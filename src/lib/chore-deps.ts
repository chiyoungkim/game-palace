/**
 * "Do after…" between chores and checklist items. Pure logic: what is pending right now, what to show on each row,
 * how to order a day's list, and which new dependencies would form a loop.
 *
 * A dependency is pending only while the EARLIER task is due or overdue and not done in its current occurrence.
 * Snoozed, skipped (the occurrence moved on), done, upcoming and inactive earlier tasks are not pending.
 */
import type { DueState } from "./chores";

export interface Dep {
  choreId: number;
  /** null = the whole chore comes later */
  itemId: string | null;
  dependsOnChoreId: number;
  /** null = the whole earlier chore */
  dependsOnItemId: string | null;
}

export interface DepChoreInfo {
  id: number;
  title: string;
  roomName: string | null;
  state: DueState | null;
  dueDay: string | null;
  checklist: { id: string; text: string }[];
  /** items ticked for the current occurrence (dueDay) */
  doneIds: string[];
}

export interface DepNote {
  choreId: number;
  itemId: string | null;
  /** the earlier task, as shown ("Clip claws") */
  title: string;
  when: "due today" | "overdue";
  href: string;
}
export interface BeforeNote {
  label: string;
  choreId: number;
  itemId: string | null;
}
export interface RowDepNotes {
  after: DepNote[];
  itemAfter: Record<string, DepNote[]>;
  before: BeforeNote[];
  itemBefore: Record<string, BeforeNote[]>;
}
export const emptyNotes = (): RowDepNotes => ({ after: [], itemAfter: {}, before: [], itemBefore: {} });

/** Is the earlier half of this dependency still waiting? Returns the note data, or null when it is not pending. */
export function pendingOf(dep: Dep, info: Map<number, DepChoreInfo>): DepNote | null {
  const e = info.get(dep.dependsOnChoreId);
  if (!e || (e.state !== "overdue" && e.state !== "today")) return null;
  let title = e.title;
  if (dep.dependsOnItemId) {
    const item = e.checklist.find((i) => i.id === dep.dependsOnItemId);
    if (!item || e.doneIds.includes(item.id)) return null;
    title = item.text;
  }
  return { choreId: e.id, itemId: dep.dependsOnItemId, title, when: e.state === "overdue" ? "overdue" : "due today", href: `#chore-${e.id}` };
}

const laterLabel = (dep: Dep, info: Map<number, DepChoreInfo>): string | null => {
  const l = info.get(dep.choreId);
  if (!l) return null;
  const item = dep.itemId ? l.checklist.find((i) => i.id === dep.itemId) : null;
  if (dep.itemId && !item) return null;
  return item ? `${item.text} (${l.roomName ?? l.title})` : `${l.title}${l.roomName ? ` (${l.roomName})` : ""}`;
};

/** Notes for every chore row: what it waits on, and what waits on it. */
export function computeNotes(deps: Dep[], info: Map<number, DepChoreInfo>): Map<number, RowDepNotes> {
  const out = new Map<number, RowDepNotes>();
  const of = (id: number) => out.get(id) ?? out.set(id, emptyNotes()).get(id)!;
  for (const d of deps) {
    const p = pendingOf(d, info);
    if (!p) continue;
    const later = of(d.choreId);
    if (d.itemId) (later.itemAfter[d.itemId] ??= []).push(p);
    else later.after.push(p);
    const label = laterLabel(d, info);
    if (!label) continue;
    const b: BeforeNote = { label, choreId: d.choreId, itemId: d.itemId };
    const earlier = of(d.dependsOnChoreId);
    if (d.dependsOnItemId) (earlier.itemBefore[d.dependsOnItemId] ??= []).push(b);
    else earlier.before.push(b);
  }
  return out;
}

/** Within each day, an earlier chore sorts before the later one that is waiting on it; everything else keeps its order. */
export function orderByDeps<T extends { kind: string; id: number; dueDay: string }>(items: T[], deps: Dep[], pending: (d: Dep) => boolean = () => true): T[] {
  const edges = deps.filter(pending).map((d) => [d.dependsOnChoreId, d.choreId] as const);
  if (edges.length === 0) return items;
  const out: T[] = [];
  for (let i = 0; i < items.length; ) {
    let j = i;
    while (j < items.length && items[j].dueDay === items[i].dueDay) j++;
    out.push(...orderGroup(items.slice(i, j), edges));
    i = j;
  }
  return out;
}

function orderGroup<T extends { kind: string; id: number }>(group: T[], edges: (readonly [number, number])[]): T[] {
  const idx = new Map<number, number>();
  group.forEach((g, i) => { if (g.kind === "chore") idx.set(g.id, i); });
  const before = group.map(() => new Set<number>()); // i -> indexes that must come first
  for (const [a, b] of edges) {
    const ia = idx.get(a), ib = idx.get(b);
    if (ia != null && ib != null && ia !== ib) before[ib].add(ia);
  }
  const placed = new Set<number>();
  const res: T[] = [];
  while (res.length < group.length) {
    let next = group.findIndex((_, i) => !placed.has(i) && [...before[i]].every((x) => placed.has(x)));
    if (next < 0) next = group.findIndex((_, i) => !placed.has(i)); // a loop slipped in: keep the original order
    placed.add(next);
    res.push(group[next]);
  }
  return res;
}

// ── loops ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Would these dependencies contain a loop? Nodes are chores ("C:1") and items ("I:1:abc"); an edge points from the
 * later task to the earlier one. A chore-level side stands for the chore AND all its items, so
 * "X after Y" plus "Y's item after X's item" is a loop even though no single pair says so.
 * `itemsOf` lists a chore's item ids (the new, unsaved list for the chore being saved).
 */
export function findCycle(deps: Dep[], itemsOf: (choreId: number) => string[]): string | null {
  const group = (c: number, i: string | null) => (i ? [`I:${c}:${i}`] : [`C:${c}`, ...itemsOf(c).map((x) => `I:${c}:${x}`)]);
  const adj = new Map<string, Set<string>>();
  for (const d of deps) {
    for (const a of group(d.choreId, d.itemId)) for (const b of group(d.dependsOnChoreId, d.dependsOnItemId)) {
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a)!.add(b);
    }
  }
  const state = new Map<string, 1 | 2>();
  const visit = (n: string): string | null => {
    state.set(n, 1);
    for (const m of adj.get(n) ?? []) {
      if (state.get(m) === 1) return m;
      if (!state.has(m)) { const r = visit(m); if (r) return r; }
    }
    state.set(n, 2);
    return null;
  };
  for (const n of adj.keys()) if (!state.has(n)) { const r = visit(n); if (r) return r; }
  return null;
}

export type DepInput = { itemId: string | null; dependsOnChoreId: number; dependsOnItemId: string | null };

/** The pairs a form posts: "<dependsOnChoreId>" or "<dependsOnChoreId>:<itemId>" per later chore/item. */
export function parseDepTarget(v: string): { dependsOnChoreId: number; dependsOnItemId: string | null } | null {
  const m = /^(\d+)(?::(.+))?$/.exec(v.trim());
  return m ? { dependsOnChoreId: Number(m[1]), dependsOnItemId: m[2] ?? null } : null;
}
export const depTarget = (d: { dependsOnChoreId: number; dependsOnItemId: string | null }) => (d.dependsOnItemId ? `${d.dependsOnChoreId}:${d.dependsOnItemId}` : String(d.dependsOnChoreId));
