import { dayKey, fmt, shiftDayKey } from "./time";

export type PalaceItemType = "event" | "stay" | "away" | "not_hosting" | "game";

export interface PalaceItem {
  key: string;
  day: string; // yyyy-MM-dd
  type: PalaceItemType;
  label: string;
  detail?: string;
  time?: string;
  href?: string;
  /** stays only: in the house ("At the Palace") or somewhere else ("Nearby") */
  place?: "house" | "external";
  /** stays only: people in the party (1 or 2) */
  people?: number;
}

export interface PalaceInput {
  tz: string;
  events: { id: number; title: string; kind: string; startAt: Date; endAt: Date; status: string; visibility?: string; originalStart?: Date }[];
  stays: {
    id: number;
    status: string;
    visibility: string;
    arriveAt: Date;
    departAt: Date;
    guestName: string;
    partnerName?: string | null;
    /** PUBLIC place label only: a house room name or an external room's locationLabel. null = no room yet (\"room TBD\"). Never an address, contact or link. */
    location?: string | null;
    place?: "house" | "external";
  }[];
  availability: { id: number; kind: "away" | "not_hosting"; startAt: Date; endAt: Date; note?: string | null }[];
  reservations: { id: number; gameName: string; gameId: number; kind: string; status: string; forDate: string | null }[];
  /** Link builder (host UI links to detail pages; guest UI later may omit). */
  hrefs?: { stay?: (id: number) => string; event?: (id: number, originalStart?: Date) => string; game?: (id: number) => string };
}

/** Calendar days (yyyy-MM-dd in tz) touched by [start, end). */
export function daysCovered(start: Date, end: Date, tz: string): string[] {
  const first = dayKey(start, tz);
  const lastInstant = end.getTime() > start.getTime() ? new Date(end.getTime() - 1) : start;
  const last = dayKey(lastInstant, tz);
  const out: string[] = [];
  let k = first;
  for (let i = 0; i < 400 && k <= last; i++) {
    out.push(k);
    k = shiftDayKey(k, 1);
  }
  return out;
}

const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;

/**
 * Items for the shared Game Palace calendar. Private stays and private events
 * never appear; only confirmed events, approved public stays, approved
 * reservations and host availability blocks do.
 */
export function buildPalaceItems(input: PalaceInput): Record<string, PalaceItem[]> {
  const { tz } = input;
  const out: Record<string, PalaceItem[]> = {};
  const push = (it: PalaceItem) => {
    (out[it.day] ??= []).push(it);
  };

  for (const e of input.events) {
    if (e.status !== "confirmed" || e.visibility === "private") continue;
    for (const day of daysCovered(e.startAt, e.endAt, tz)) {
      push({
        key: `event-${e.id}-${e.originalStart?.getTime() ?? 0}-${day}`,
        day,
        type: "event",
        label: e.title,
        detail: e.kind.replace("_", " "),
        time: day === dayKey(e.startAt, tz) ? fmt(e.startAt, tz, "h:mm a") : undefined,
        href: input.hrefs?.event?.(e.id, e.originalStart),
      });
    }
  }

  for (const s of input.stays) {
    if (s.status !== "approved" || s.visibility !== "public") continue;
    const names = s.partnerName ? `${firstName(s.guestName)} & ${firstName(s.partnerName)}` : firstName(s.guestName);
    const verbHere = s.partnerName ? "are here" : "is here";
    const days = daysCovered(s.arriveAt, s.departAt, tz);
    const arriveDay = dayKey(s.arriveAt, tz);
    const departDay = dayKey(s.departAt, tz);
    for (const day of days) {
      // label is "Name · place"; detail says what is happening that day
      let detail = verbHere;
      let time: string | undefined;
      if (day === arriveDay && day === departDay) {
        detail = "visiting";
        time = `${fmt(s.arriveAt, tz, "h:mm a")} - ${fmt(s.departAt, tz, "h:mm a")}`;
      } else if (day === arriveDay) {
        detail = s.partnerName ? "arrive" : "arrives";
        time = fmt(s.arriveAt, tz, "h:mm a");
      } else if (day === departDay) {
        detail = s.partnerName ? "leave" : "leaves";
        time = fmt(s.departAt, tz, "h:mm a");
      }
      push({
        key: `stay-${s.id}-${day}`,
        day,
        type: "stay",
        label: `${names} · ${s.location?.trim() || "room TBD"}`,
        detail,
        time,
        href: input.hrefs?.stay?.(s.id),
        place: s.place ?? "house",
        people: s.partnerName ? 2 : 1,
      });
    }
  }

  for (const a of input.availability) {
    for (const day of daysCovered(a.startAt, a.endAt, tz)) {
      push({
        key: `${a.kind}-${a.id}-${day}`,
        day,
        type: a.kind,
        label: a.kind === "away" ? "Hosts away" : "Not hosting",
        detail: a.note ?? undefined,
      });
    }
  }

  for (const r of input.reservations) {
    if (r.kind !== "reserve" || r.status !== "approved" || !r.forDate) continue;
    push({
      key: `game-${r.id}`,
      day: r.forDate,
      type: "game",
      label: `${r.gameName} reserved`,
      href: input.hrefs?.game?.(r.gameId),
    });
  }

  const order: Record<PalaceItemType, number> = { event: 0, game: 1, stay: 2, away: 3, not_hosting: 3 };
  for (const day of Object.keys(out)) out[day].sort((a, b) => order[a.type] - order[b.type] || a.key.localeCompare(b.key));
  return out;
}
