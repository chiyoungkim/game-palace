import type { AvailabilityLike, CheckContext, StayLike, Warning } from "./types";

const HOUR = 3600_000;

const shortDay = (d: Date, tz = "UTC") => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(d);
const joinNames = (n: string[]) => (n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} & ${n[n.length - 1]}`);

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** Max over instants within `stay` of the sum of `weight(other)` for overlapping `others`. */
function peakConcurrent(stay: StayLike, others: StayLike[], weight: (s: StayLike) => number): number {
  const points = [stay.arriveAt.getTime()];
  for (const o of others) {
    const t = o.arriveAt.getTime();
    if (t > stay.arriveAt.getTime() && t < stay.departAt.getTime()) points.push(t);
  }
  let peak = 0;
  for (const t of points) {
    let sum = 0;
    for (const o of others) {
      if (o.arriveAt.getTime() <= t && t < o.departAt.getTime()) sum += weight(o);
    }
    peak = Math.max(peak, sum);
  }
  return peak;
}

function blocksOverlapping(stay: StayLike, availability: AvailabilityLike[], kind: AvailabilityLike["kind"]) {
  return availability.filter((a) => a.kind === kind && overlaps(stay.arriveAt, stay.departAt, a.startAt, a.endAt));
}

/**
 * Check a stay against the approved stays, availability blocks and house settings.
 * Only APPROVED stays (other than the one being checked) count against it.
 */
export function checkStay(stay: StayLike, ctx: CheckContext): Warning[] {
  const warnings: Warning[] = [];
  const { room, settings } = ctx;
  const external = room?.kind === "external" || (stay.roomId != null && stay.external === true);
  const others = ctx.approvedStays.filter((s) => s.id == null || stay.id == null || s.id !== stay.id);
  // Only people physically in the house count toward house capacity, dogs and allergies.
  const overlapping = others.filter((o) => !o.external && overlaps(stay.arriveAt, stay.departAt, o.arriveAt, o.departAt));

  if (stay.roomId == null) {
    warnings.push({ code: "NO_ROOM", severity: "warn", message: "No room has been assigned to this stay." });
  } else {
    const sameRoom = others.filter((o) => o.roomId === stay.roomId);
    const clash = sameRoom.filter((o) => overlaps(stay.arriveAt, stay.departAt, o.arriveAt, o.departAt));
    // Rooms are never exclusive: friends can share any room. This is a heads-up, never a blocker.
    if (clash.length > 0) {
      const names = [...new Set(clash.map((c) => c.label).filter((x): x is string => !!x))];
      const dates = clash.map((c) => `${shortDay(c.arriveAt, settings.timezone)}–${shortDay(c.departAt, settings.timezone)}`).join(", ");
      warnings.push({
        code: "ROOM_DOUBLE_BOOKED",
        severity: "warn",
        message: `Room shared with ${names.length ? joinNames(names) : `${clash.length} other stay${clash.length === 1 ? "" : "s"}`} (${dates}).`,
      });
    }
    const buffer = settings.turnoverBufferHours * HOUR;
    let tightest: number | null = null;
    for (const o of sameRoom) {
      let gap: number | null = null;
      if (o.departAt.getTime() <= stay.arriveAt.getTime()) gap = stay.arriveAt.getTime() - o.departAt.getTime();
      else if (stay.departAt.getTime() <= o.arriveAt.getTime()) gap = o.arriveAt.getTime() - stay.departAt.getTime();
      if (gap != null && gap < buffer && (tightest == null || gap < tightest)) tightest = gap;
    }
    if (tightest != null && !external) {
      const hrs = Math.round((tightest / HOUR) * 10) / 10;
      warnings.push({
        code: "TIGHT_TURNOVER",
        severity: "warn",
        message: `Only ${hrs}h between stays in this room (buffer is ${settings.turnoverBufferHours}h).`,
      });
    }
    if (room && room.sleeps != null) {
      // capacity is only a suggestion: everyone overlapping in this room, at the busiest moment
      const peak = peakConcurrent(stay, clash, (o) => o.partySize);
      if (peak + stay.partySize > room.sleeps) {
        warnings.push({
          code: "ROOM_OVER_CAPACITY",
          severity: "warn",
          message: `Sleeps ${room.sleeps} — ${peak + stay.partySize} people booked${room.name ? ` in ${room.name}` : ""}.`,
        });
      }
    }
    if (room && !external && stay.bringingDog && !room.dogFriendly) {
      warnings.push({
        code: "DOG_ROOM",
        severity: "warn",
        message: `${room.name ?? "This room"} is not marked dog-friendly.`,
      });
    }
  }

  const peakPeople = peakConcurrent(stay, overlapping, (s) => s.partySize);
  if (!external && peakPeople + stay.partySize > settings.maxOccupancy) {
    warnings.push({
      code: "HOUSE_OVER_CAPACITY",
      severity: "warn",
      message: `Up to ${peakPeople + stay.partySize} people in the house at once (max ${settings.maxOccupancy}).`,
    });
  }

  if (!external && stay.bringingDog) {
    const myDogs = Math.max(stay.dogCount, 1);
    const peakDogs = peakConcurrent(stay, overlapping, (s) => (s.bringingDog ? Math.max(s.dogCount, 1) : 0));
    if (peakDogs + myDogs > settings.maxDogs) {
      warnings.push({
        code: "TOO_MANY_DOGS",
        severity: "warn",
        message: `Up to ${peakDogs + myDogs} dogs at once (max ${settings.maxDogs}).`,
      });
    }
  }

  const allergyConflict =
    !external &&
    ((stay.petAllergy && overlapping.some((o) => o.bringingDog)) ||
    (stay.bringingDog && overlapping.some((o) => o.petAllergy)));
  if (allergyConflict) {
    warnings.push({
      code: "PET_ALLERGY",
      severity: "warn",
      message: stay.petAllergy
        ? "This guest has a pet allergy and a dog is staying at the same time."
        : "A guest with a pet allergy is staying at the same time as this dog.",
    });
  }

  if (blocksOverlapping(stay, ctx.availability, "away").length > 0) {
    warnings.push({ code: "HOSTS_AWAY", severity: "warn", message: "Hosts are marked away during part of this stay." });
  }
  if (blocksOverlapping(stay, ctx.availability, "not_hosting").length > 0) {
    warnings.push({ code: "HOSTS_NOT_HOSTING", severity: "warn", message: "Hosts are not hosting during part of this stay." });
  }

  return warnings;
}

export const hasBlock = (w: Warning[]) => w.some((x) => x.severity === "block");
