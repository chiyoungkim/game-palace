import type { House, Stay } from "@/lib/data";
import { guestRowsOf } from "@/lib/stay-guests";
import { nights } from "@/lib/format";
import { type Ctx, when } from "./tool";

/** Text a guest typed. Always returned under this key (never mixed into other fields), so it can be treated as data. */
export interface GuestWritten { [k: string]: string | string[] | null | undefined }

export function compact<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && v.length === 0))) as T;
}

export function stayView(s: Stay, house: House, ctx: Pick<Ctx, "tz">) {
  const room = s.roomId != null ? house.roomById.get(s.roomId) : null;
  const guests = guestRowsOf(s).map((g) => {
    const u = g.userId != null ? house.userById.get(g.userId) : null;
    // people who are not in the system have names someone typed: flagged as untrusted, never used to build other text
    return g.userId != null ? { userId: g.userId, name: u?.name ?? "Someone", primary: g.isPrimary } : { userId: null, name: g.guestName ?? "Guest", primary: g.isPrimary, untrusted: true };
  });
  return {
    id: s.id,
    status: s.status,
    guests,
    partySize: guests.length,
    room: room ? { id: room.id, name: room.name, external: room.kind === "external" } : s.staysElsewhere ? { id: null, name: "Staying elsewhere", external: true } : null,
    arrive: when(s.arriveAt, ctx.tz),
    depart: when(s.departAt, ctx.tz),
    nights: nights(s.arriveAt, s.departAt),
    visibility: s.visibility,
    source: s.source,
    bringingDog: s.bringingDog ? s.dogCount : 0,
    pickupNeeded: s.pickupNeeded || undefined,
    earlyCheckin: s.earlyCheckin || undefined,
    lateCheckout: s.lateCheckout || undefined,
    hostNotes: s.hostNotes ?? undefined,
    guestWrittenText: compact({ guestNotes: s.guestNotes, dietaryNotes: s.dietaryNotes, plusOneNotes: s.plusOneNotes, pickupDetails: s.pickupDetails, elsewhere: s.elsewhereLabel }),
  };
}
