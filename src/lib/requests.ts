import { dayStatus, stayDays, type AvOptions } from "./availability";
import { fmtKey } from "./chores";

/** Limits an admin sets in Settings. */
export interface RequestLimits {
  maxNights: number;
  maxAheadDays: number;
}

/** Returns a friendly error, or null when the dates are acceptable. */
export function validateRequestWindow(arriveAt: Date, departAt: Date, now: Date, limits: RequestLimits): string | null {
  if (departAt.getTime() <= arriveAt.getTime()) return "Departure must be after arrival.";
  if (arriveAt.getTime() < now.getTime() - 12 * 3600_000) return "Arrival can't be in the past.";
  const nights = Math.ceil((departAt.getTime() - arriveAt.getTime()) / 86400_000);
  if (nights > limits.maxNights) return `Stays can be up to ${limits.maxNights} night${limits.maxNights === 1 ? "" : "s"} when requested here. For longer, add a note and ask the hosts directly.`;
  if (arriveAt.getTime() > now.getTime() + limits.maxAheadDays * 86400_000) return `Requests can be made up to ${Math.round(limits.maxAheadDays / 30.5)} months ahead.`;
  return null;
}

function ranges(days: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < days.length) {
    let j = i;
    while (j + 1 < days.length && Date.parse(days[j + 1]) - Date.parse(days[j]) === 86400_000) j++;
    out.push(i === j ? fmtKey(days[i]) : `${fmtKey(days[i])}–${days[j].slice(8).replace(/^0/, "")}`);
    i = j + 1;
  }
  return out;
}

/**
 * Soft, privacy-safe heads-ups shown before a guest submits. Never mentions names, notes or who is staying.
 */
export function requestHeadsUp(input: {
  arriveAt: Date;
  departAt: Date;
  tz: string;
  bringingDog: boolean;
  av: AvOptions;
  /** approved house stays that include a dog (anonymous) */
  dogStays: { arriveAt: Date; departAt: Date }[];
}): string[] {
  const days = stayDays(input.arriveAt, input.departAt, input.tz);
  const by = (s: string) => days.filter((d) => dayStatus(d, input.tz, input.av) === s);
  const out: string[] = [];
  const away = by("hosts_away");
  if (away.length) out.push(`Hosts are away ${ranges(away).join(", ")}.`);
  const notHosting = by("not_hosting");
  if (notHosting.length) out.push(`Hosts aren't hosting ${ranges(notHosting).join(", ")}.`);
  const full = by("full");
  if (full.length) out.push(`The house is full ${ranges(full).join(", ")}.`);
  else {
    const limited = by("limited");
    if (limited.length) out.push(`The house is getting busy ${ranges(limited).join(", ")}.`);
  }
  if (input.bringingDog && input.dogStays.some((d) => d.arriveAt < input.departAt && input.arriveAt < d.departAt)) out.push("Another dog is visiting then.");
  return out;
}

/** Fields of a stay a change request can alter. */
export interface ChangeLike {
  proposedArriveAt: Date | null;
  proposedDepartAt: Date | null;
  proposedRoomId: number | null;
  proposedCancel: boolean;
}
export interface StayPatch {
  status?: "cancelled";
  arriveAt?: Date;
  departAt?: Date;
  roomId?: number;
}

/** What approving a change request does to the stay. */
export function applyChange(c: ChangeLike): StayPatch {
  if (c.proposedCancel) return { status: "cancelled" };
  const patch: StayPatch = {};
  if (c.proposedArriveAt) patch.arriveAt = c.proposedArriveAt;
  if (c.proposedDepartAt) patch.departAt = c.proposedDepartAt;
  if (c.proposedRoomId) patch.roomId = c.proposedRoomId;
  return patch;
}

export function describeChange(c: ChangeLike, fmt: (d: Date) => string, roomName?: (id: number) => string): string {
  if (c.proposedCancel) return "Cancel this stay";
  const parts: string[] = [];
  if (c.proposedArriveAt) parts.push(`arrive ${fmt(c.proposedArriveAt)}`);
  if (c.proposedDepartAt) parts.push(`leave ${fmt(c.proposedDepartAt)}`);
  if (c.proposedRoomId) parts.push(`room: ${roomName?.(c.proposedRoomId) ?? "other room"}`);
  return parts.length ? parts.join(", ") : "No change";
}
