export type Severity = "block" | "warn";

export type WarningCode =
  | "ROOM_DOUBLE_BOOKED"
  | "TIGHT_TURNOVER"
  | "ROOM_OVER_CAPACITY"
  | "HOUSE_OVER_CAPACITY"
  | "TOO_MANY_DOGS"
  | "DOG_ROOM"
  | "PET_ALLERGY"
  | "HOSTS_AWAY"
  | "HOSTS_NOT_HOSTING"
  | "NO_ROOM";

export interface Warning<C extends string = WarningCode> {
  code: C;
  severity: Severity;
  message: string;
}

/** The slice of a stay the rules engine needs. */
export interface StayLike {
  id?: number | null;
  roomId: number | null;
  arriveAt: Date;
  departAt: Date;
  /** 1 or 2 */
  partySize: number;
  bringingDog: boolean;
  dogCount: number;
  /** True when anyone in the party has a pet allergy. */
  petAllergy: boolean;
}

export interface RoomLike {
  id: number;
  name?: string;
  sleeps: number;
  dogFriendly: boolean;
}

export interface AvailabilityLike {
  kind: "away" | "not_hosting";
  startAt: Date;
  endAt: Date;
  note?: string | null;
}

export interface RuleSettings {
  maxOccupancy: number;
  maxDogs: number;
  turnoverBufferHours: number;
  emptyRoomResetDays: number;
}

export interface CheckContext {
  /** The room the checked stay is assigned to (null if none). */
  room: RoomLike | null;
  /** Approved stays (the stay being checked is excluded by id if present). */
  approvedStays: StayLike[];
  availability: AvailabilityLike[];
  settings: RuleSettings;
}
