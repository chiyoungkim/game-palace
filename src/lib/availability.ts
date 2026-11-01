import { dayKey, parseLocalInput, shiftDayKey } from "./time";

/**
 * Guest-facing availability. Computed from approved stays (private ones count toward capacity but are never
 * identified), house capacity and host availability blocks. Pure; no names ever pass through here.
 */
export type DayStatus = "open" | "limited" | "full" | "hosts_away" | "not_hosting";

export interface AvStay {
  arriveAt: Date;
  departAt: Date;
  partySize: number;
  roomId: number | null;
  /** stays in external rooms do not use house capacity */
  external?: boolean;
}
export interface AvBlock {
  kind: "away" | "not_hosting";
  startAt: Date;
  endAt: Date;
}
export interface AvOptions {
  stays: AvStay[];
  blocks: AvBlock[];
  maxOccupancy: number;
  /** active house room ids */
  houseRoomIds: number[];
}

const overlaps = (aS: Date, aE: Date, bS: Date, bE: Date) => aS.getTime() < bE.getTime() && bS.getTime() < aE.getTime();

export function dayStatus(day: string, tz: string, o: AvOptions): DayStatus {
  const start = parseLocalInput(day, tz);
  const end = parseLocalInput(shiftDayKey(day, 1), tz);
  if (o.blocks.some((b) => b.kind === "not_hosting" && overlaps(start, end, b.startAt, b.endAt))) return "not_hosting";
  if (o.blocks.some((b) => b.kind === "away" && overlaps(start, end, b.startAt, b.endAt))) return "hosts_away";
  const inHouse = o.stays.filter((s) => !s.external && overlaps(start, end, s.arriveAt, s.departAt));
  const people = inHouse.reduce((n, s) => n + s.partySize, 0);
  const roomsFree = o.houseRoomIds.filter((id) => !inHouse.some((s) => s.roomId === id)).length;
  const rooms = o.houseRoomIds.length;
  if (people >= o.maxOccupancy || (rooms > 0 && roomsFree === 0)) return "full";
  if (people >= Math.ceil(o.maxOccupancy / 2) || (rooms >= 3 && roomsFree <= 1)) return "limited";
  return "open";
}

/** Status for every day of a yyyy-MM month. */
export function monthAvailability(month: string, tz: string, o: AvOptions): Record<string, DayStatus> {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: Record<string, DayStatus> = {};
  for (let d = 1; d <= count; d++) {
    const k = `${month}-${String(d).padStart(2, "0")}`;
    out[k] = dayStatus(k, tz, o);
  }
  return out;
}

export const STATUS_LABEL: Record<DayStatus, string> = {
  open: "Open",
  limited: "Limited",
  full: "Full",
  hosts_away: "Hosts away",
  not_hosting: "Not hosting",
};

/** Calendar days (in tz) touched by [arrive, depart). */
export function stayDays(arrive: Date, depart: Date, tz: string): string[] {
  const first = dayKey(arrive, tz);
  const last = dayKey(new Date(Math.max(arrive.getTime(), depart.getTime() - 1)), tz);
  const out: string[] = [];
  for (let k = first, i = 0; k <= last && i < 400; k = shiftDayKey(k, 1), i++) out.push(k);
  return out;
}
