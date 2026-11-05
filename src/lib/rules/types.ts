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
  /** everyone in the party (any number) */
  partySize: number;
  /** names shown in "Room shared with …" warnings (first names) */
  label?: string;
  bringingDog: boolean;
  dogCount: number;
  /** True when anyone in the party has a pet allergy. */
  petAllergy: boolean;
  /** True when the stay is in an external room (not in the house). Such stays never count toward house capacity, dogs or allergies. */
  external?: boolean;
}

export interface RoomLike {
  id: number;
  name?: string;
  /** null = unknown/unlimited (external rooms) */
  sleeps: number | null;
  dogFriendly: boolean;
  kind?: "house" | "external";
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
  /** IANA zone for dates in warning messages (UTC when missing) */
  timezone?: string;
}

export interface CheckContext {
  /** The room the checked stay is assigned to (null if none). */
  room: RoomLike | null;
  /** Approved stays (the stay being checked is excluded by id if present). */
  approvedStays: StayLike[];
  availability: AvailabilityLike[];
  settings: RuleSettings;
}
