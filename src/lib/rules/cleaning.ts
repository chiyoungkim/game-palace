import { dayKey } from "../time";
import type { RuleSettings } from "./types";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export type TaskKind = "turnover" | "pre_arrival_reset" | "post_event" | "laundry" | "restock" | "custom";

export interface CleaningStay {
  id: number;
  roomId: number | null;
  arriveAt: Date;
  departAt: Date;
}
export interface CleaningEvent {
  id: number;
  title: string;
  endAt: Date;
  /** Original start of one occurrence of a recurring event. Omit/null for one-off events. */
  occurrenceStart?: Date | null;
}
export interface CleaningRoom {
  id: number;
  name: string;
  /** External rooms (a friend's place, an Airbnb) never get cleaning tasks. */
  kind?: "house" | "external";
  /** per-room override of the default turnover checklist (null/undefined = default) */
  turnoverChecklist?: string[] | null;
  /** spaces (e.g. its bathroom) whose turnover checklist rides along with this room's turnover */
  linkedSpaceIds?: number[];
}
export interface CleaningSpace {
  id: number;
  name: string;
  floor?: string | null;
  spaceType?: string | null;
  turnoverChecklist?: string[] | null;
}
/** Editable checklists (Settings); null/undefined = the built-in defaults. */
export interface ChecklistConfig {
  turnover?: string[] | null;
  preArrival?: string[] | null;
  space?: string[] | null;
  spaces?: CleaningSpace[];
  /** day boundary for "same bathroom, same day" */
  tz?: string;
}
export interface CleaningSupply {
  id: number;
  name: string;
  quantity: number;
  lowThreshold: number;
}

export interface TaskDraft {
  /** Stable identity so repeated syncs are idempotent and done tasks are never duplicated. */
  autoKey: string;
  kind: TaskKind;
  title: string;
  roomId: number | null;
  stayId: number | null;
  eventId: number | null;
  dueAt: Date;
  urgent: boolean;
  checklist: string[];
}

export const TURNOVER_CHECKLIST = [
  "Strip the bed",
  "Wash sheets",
  "Remake bed with clean set",
  "Bathroom wipe-down",
  "Empty trash",
  "Vacuum",
  "Restock towels and toiletries",
];
export const SPACE_TURNOVER_CHECKLIST = ["Clean toilet", "Wipe sink and mirror", "Clean shower or tub", "Replace towels", "Empty trash", "Wash floor"];
export const RESET_CHECKLIST = ["Dust surfaces", "Air out the room", "Check the bed is made", "Put towels out"];
/** A checklist entry that starts with "## " is a section heading, not a tickable item. */
export const HEADING_PREFIX = "## ";
export const isHeadingItem = (item: string) => item.startsWith(HEADING_PREFIX);
const TYPE_LABEL: Record<string, string> = { bathroom: "Bathroom", kitchen: "Kitchen", living: "Living area", bedroom: "Bedroom", outdoor: "Outdoor", utility: "Utility" };
/** "Bathroom (upstairs)" when the space has a type and a floor, else its name. */
export function spaceHeading(s: CleaningSpace): string {
  const t = s.spaceType ? TYPE_LABEL[s.spaceType] : undefined;
  return `${HEADING_PREFIX}${t && s.floor ? `${t} (${s.floor.toLowerCase()})` : s.name}`;
}
export const POST_EVENT_CHECKLIST = ["Dishes", "Wipe tables", "Floors", "Trash", "Recycling"];

/** One-off events keep their original key; occurrences of a series add the occurrence's original start. */
export const postEventKey = (eventId: number, occurrenceStart?: Date | null) =>
  occurrenceStart ? `post_event:event:${eventId}:${occurrenceStart.toISOString()}` : `post_event:event:${eventId}`;

/**
 * Deterministic cleaning task generator. Inputs must already be filtered to
 * approved stays and confirmed events. `now` only feeds restock dueAt.
 */
export function generateCleaningTasks(
  approvedStays: CleaningStay[],
  events: CleaningEvent[],
  rooms: CleaningRoom[],
  settings: Pick<RuleSettings, "emptyRoomResetDays">,
  supplies: CleaningSupply[] = [],
  now: Date = new Date(0),
  config: ChecklistConfig = {},
): TaskDraft[] {
  const drafts: TaskDraft[] = [];
  const roomName = new Map(rooms.map((r) => [r.id, r.name]));
  const externalRooms = new Set(rooms.filter((r) => r.kind === "external").map((r) => r.id));
  const spaceById = new Map((config.spaces ?? []).map((sp) => [sp.id, sp]));
  const tz = config.tz ?? "UTC";
  const shared = new Set<string>(); // "<space>|<day>": a shared bathroom is listed once per day
  const defaultTurnover = config.turnover?.length ? config.turnover : TURNOVER_CHECKLIST;
  const defaultReset = config.preArrival?.length ? config.preArrival : RESET_CHECKLIST;
  const stays = [...approvedStays].sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime() || a.id - b.id);
  const turnoverChecklistFor = (room: CleaningRoom | undefined, departAt: Date): string[] => {
    const items = [...(room?.turnoverChecklist?.length ? room.turnoverChecklist : defaultTurnover)];
    for (const id of room?.linkedSpaceIds ?? []) {
      const sp = spaceById.get(id);
      if (!sp) continue;
      const key = `${id}|${dayKey(departAt, tz)}`;
      if (shared.has(key)) continue;
      shared.add(key);
      items.push(spaceHeading(sp), ...(sp.turnoverChecklist?.length ? sp.turnoverChecklist : config.space?.length ? config.space : SPACE_TURNOVER_CHECKLIST));
    }
    return items;
  };

  // Several stays can share a room. Overlapping stays in one room form a "cluster": the room turns over (and its sheets are
  // washed) when the LAST of them leaves, and it only needs a pre-arrival reset before the FIRST arrival of the cluster.
  const clusterOf = new Map<number, CleaningStay[]>();
  const byRoom = new Map<number, CleaningStay[]>();
  for (const st of stays) if (st.roomId != null && !externalRooms.has(st.roomId)) byRoom.set(st.roomId, [...(byRoom.get(st.roomId) ?? []), st]);
  for (const list of byRoom.values()) {
    let cur: CleaningStay[] = [];
    let end = -Infinity;
    const flush = () => { for (const m of cur) clusterOf.set(m.id, cur); cur = []; };
    for (const st of list) { // sorted by arrival
      if (cur.length && st.arriveAt.getTime() >= end) flush();
      cur.push(st);
      end = Math.max(end, st.departAt.getTime());
    }
    flush();
  }

  for (const stay of stays) {
    if (stay.roomId == null || externalRooms.has(stay.roomId)) continue;
    const name = roomName.get(stay.roomId) ?? `Room ${stay.roomId}`;
    const room = rooms.find((r) => r.id === stay.roomId);
    const cluster = clusterOf.get(stay.id) ?? [stay];
    const clusterIds = new Set(cluster.map((c) => c.id));
    const sameRoom = stays.filter((s) => s.roomId === stay.roomId && s.id !== stay.id);
    const outside = sameRoom.filter((s) => !clusterIds.has(s.id));
    const last = [...cluster].sort((a, b) => b.departAt.getTime() - a.departAt.getTime() || a.id - b.id)[0];
    const first = cluster[0]; // sorted by arrival, then id

    if (last.id === stay.id) {
      // Turnover + laundry when the room becomes empty
      const nextArrival = outside
        .filter((s) => s.arriveAt.getTime() >= stay.departAt.getTime())
        .sort((a, b) => a.arriveAt.getTime() - b.arriveAt.getTime())[0];
      const urgent = !!nextArrival && nextArrival.arriveAt.getTime() - stay.departAt.getTime() <= DAY;
      drafts.push({
        autoKey: `turnover:stay:${stay.id}`,
        kind: "turnover",
        title: `Turnover: ${name}`,
        roomId: stay.roomId,
        stayId: stay.id,
        eventId: null,
        dueAt: stay.departAt,
        urgent,
        checklist: turnoverChecklistFor(room, stay.departAt),
      });
      drafts.push({
        autoKey: `laundry:stay:${stay.id}`,
        kind: "laundry",
        title: `Wash sheets from ${name}`,
        roomId: stay.roomId,
        stayId: stay.id,
        eventId: null,
        dueAt: stay.departAt,
        urgent,
        checklist: [],
      });
    }

    // Pre-arrival reset if the room has sat empty for a while (before the first arrival of a cluster only)
    if (first.id === stay.id) {
      const windowStart = stay.arriveAt.getTime() - settings.emptyRoomResetDays * DAY;
      const recentlyUsed = outside.some(
        (s) => s.departAt.getTime() > windowStart && s.departAt.getTime() <= stay.arriveAt.getTime(),
      );
      if (!recentlyUsed) {
        drafts.push({
          autoKey: `reset:stay:${stay.id}`,
          kind: "pre_arrival_reset",
          title: `Pre-arrival reset: ${name}`,
          roomId: stay.roomId,
          stayId: stay.id,
          eventId: null,
          dueAt: new Date(stay.arriveAt.getTime() - DAY),
          urgent: false,
          checklist: [...defaultReset],
        });
      }
    }
  }

  const sortedEvents = [...events].sort((a, b) => a.id - b.id || (a.occurrenceStart?.getTime() ?? 0) - (b.occurrenceStart?.getTime() ?? 0));
  for (const ev of sortedEvents) {
    drafts.push({
      autoKey: postEventKey(ev.id, ev.occurrenceStart),
      kind: "post_event",
      title: `Post-event reset: ${ev.title}`,
      roomId: null,
      stayId: null,
      eventId: ev.id,
      dueAt: ev.endAt,
      urgent: false,
      checklist: [...POST_EVENT_CHECKLIST],
    });
  }

  for (const s of [...supplies].sort((a, b) => a.id - b.id)) {
    if (s.quantity <= s.lowThreshold) {
      drafts.push({
        autoKey: `restock:supply:${s.id}`,
        kind: "restock",
        title: `Restock: ${s.name}`,
        roomId: null,
        stayId: null,
        eventId: null,
        dueAt: now,
        urgent: false,
        checklist: [],
      });
    }
  }

  return drafts;
}

export interface ExistingTask {
  id: number;
  autoGenerated: boolean;
  autoKey: string | null;
  status: "todo" | "done" | "skipped";
  checklist: string[];
}

export interface SyncPlan {
  deleteIds: number[];
  updates: { id: number; draft: TaskDraft; resetChecklistProgress: boolean }[];
  inserts: TaskDraft[];
}

/**
 * Reconcile generated drafts with existing tasks.
 * - Manual tasks and done/skipped tasks are never touched (and are not regenerated).
 * - Auto todo tasks no longer produced by the generator are deleted.
 * - Auto todo tasks still produced are refreshed in place (keeps checklist ticks).
 * - New drafts are inserted.
 */
export function planCleaningSync(existing: ExistingTask[], drafts: TaskDraft[]): SyncPlan {
  const draftByKey = new Map(drafts.map((d) => [d.autoKey, d]));
  const settledKeys = new Set(
    existing.filter((t) => t.autoGenerated && t.status !== "todo" && t.autoKey).map((t) => t.autoKey as string),
  );
  const deleteIds: number[] = [];
  const updates: SyncPlan["updates"] = [];
  const keptKeys = new Set<string>();

  for (const t of existing) {
    if (!t.autoGenerated || t.status !== "todo") continue;
    const draft = t.autoKey ? draftByKey.get(t.autoKey) : undefined;
    if (!draft || keptKeys.has(draft.autoKey) || settledKeys.has(draft.autoKey)) {
      deleteIds.push(t.id);
      continue;
    }
    keptKeys.add(draft.autoKey);
    updates.push({
      id: t.id,
      draft,
      resetChecklistProgress: JSON.stringify(t.checklist) !== JSON.stringify(draft.checklist),
    });
  }

  const inserts = drafts.filter((d) => !keptKeys.has(d.autoKey) && !settledKeys.has(d.autoKey));
  return { deleteIds, updates, inserts };
}
