import type { CheckContext, StayLike } from "@/lib/rules";

export const H = 3600_000;
export const D = 24 * H;
export const T0 = new Date("2026-11-10T12:00:00Z").getTime();
export const at = (hours: number) => new Date(T0 + hours * H);

let n = 100;
export function stay(over: Partial<StayLike> = {}): StayLike {
  return {
    id: ++n,
    roomId: 1,
    arriveAt: at(0),
    departAt: at(48),
    partySize: 1,
    bringingDog: false,
    dogCount: 0,
    petAllergy: false,
    ...over,
  };
}

export function ctx(over: Partial<CheckContext> = {}): CheckContext {
  return {
    room: { id: 1, name: "Den", sleeps: 2, dogFriendly: true },
    approvedStays: [],
    availability: [],
    settings: { maxOccupancy: 8, maxDogs: 2, turnoverBufferHours: 3, emptyRoomResetDays: 14 },
    ...over,
  };
}
