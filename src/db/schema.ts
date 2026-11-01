import {
  pgTable,
  pgEnum,
  serial,
  integer,
  text,
  boolean,
  timestamp,
  jsonb,
  date,
  numeric,
  primaryKey,
  unique,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const userRole = pgEnum("user_role", ["admin", "visitor"]);
export const stayStatus = pgEnum("stay_status", ["requested", "approved", "declined", "cancelled"]);
export const visibility = pgEnum("visibility", ["public", "private"]);
export const staySource = pgEnum("stay_source", ["host", "guest"]);
export const changeStatus = pgEnum("change_status", ["pending", "approved", "declined"]);
export const availabilityKind = pgEnum("availability_kind", ["away", "not_hosting"]);
export const eventKind = pgEnum("event_kind", ["game_night", "dnd", "party", "activity", "other"]);
export const eventStatus = pgEnum("event_status", ["proposed", "confirmed", "cancelled"]);
export const recurrenceKind = pgEnum("recurrence_kind", ["none", "weekly", "every_2_weeks", "monthly_by_weekday", "monthly_by_date"]);
export const occurrenceStatus = pgEnum("occurrence_status", ["cancelled", "modified"]);
export const choreCategory = pgEnum("chore_category", ["cleaning", "maintenance", "seasonal", "yard", "other"]);
export const choreScheduleType = pgEnum("chore_schedule_type", ["fixed", "after_completion", "one_off"]);
export const choreRecurrence = pgEnum("chore_recurrence", ["daily", "weekly", "every_n_weeks", "monthly_by_date", "monthly_by_weekday", "every_n_months", "yearly"]);
export const choreIntervalUnit = pgEnum("chore_interval_unit", ["days", "weeks", "months"]);
export const roomKind = pgEnum("room_kind", ["house", "external"]);
export const roomDetailsVisibility = pgEnum("room_details_visibility", ["admins_only", "staying_guests", "everyone_signed_in"]);
export const guideVisibility = pgEnum("guide_visibility", ["everyone_signed_in", "staying_guests", "admins_only"]);
export const commentSubject = pgEnum("comment_subject", ["stay", "change", "game", "event"]);
export const rsvp = pgEnum("rsvp", ["yes", "maybe", "no"]);
export const taskKind = pgEnum("task_kind", ["turnover", "pre_arrival_reset", "post_event", "laundry", "restock", "custom"]);
export const taskStatus = pgEnum("task_status", ["todo", "done", "skipped"]);
export const supplyCategory = pgEnum("supply_category", ["linens", "toiletries", "cleaning", "kitchen", "other"]);
export const linenStatus = pgEnum("linen_status", ["clean", "in_use", "dirty"]);
export const gameKind = pgEnum("game_kind", ["board", "mtg_deck", "video", "other"]);
export const gameRequestKind = pgEnum("game_request_kind", ["suggest", "reserve"]);
export const gameRequestStatus = pgEnum("game_request_status", ["pending", "approved", "declined", "cancelled"]);

export const settings = pgTable("settings", {
  id: serial("id").primaryKey(),
  houseName: text("house_name").notNull().default("The Game Palace"),
  timezone: text("timezone").notNull().default("America/New_York"),
  maxOccupancy: integer("max_occupancy").notNull().default(8),
  maxDogs: integer("max_dogs").notNull().default(2),
  turnoverBufferHours: integer("turnover_buffer_hours").notNull().default(3),
  emptyRoomResetDays: integer("empty_room_reset_days").notNull().default(14),
  icsToken: text("ics_token").notNull(),
  includeChoresInCalendar: boolean("include_chores_in_calendar").notNull().default(true),
  // guest portal
  guestsCanChooseRoom: boolean("guests_can_choose_room").notNull().default(true),
  maxRequestNights: integer("max_request_nights").notNull().default(14),
  maxRequestAheadDays: integer("max_request_ahead_days").notNull().default(183),
  adminEmailRequests: boolean("admin_email_requests").notNull().default(true),
  adminEmailComments: boolean("admin_email_comments").notNull().default(true),
  adminEmailDigest: boolean("admin_email_digest").notNull().default(true),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // Optional: people without an email simply cannot sign in. Unique when present (Postgres allows many NULLs).
  email: text("email").unique(),
  role: userRole("role").notNull().default("visitor"),
  disabled: boolean("disabled").notNull().default(false),
  lastLoginAt: ts("last_login_at"),
  avatarUrl: text("avatar_url"),
  phone: text("phone"),
  partnerUserId: integer("partner_user_id"),
  hasDog: boolean("has_dog").notNull().default(false),
  dogNotes: text("dog_notes"),
  petAllergy: boolean("pet_allergy").notNull().default(false),
  notes: text("notes"),
  dietaryNotes: text("dietary_notes"),
  preferredRoomId: integer("preferred_room_id"),
  /** per-category email opt-out: { requests: false, ... } (missing = on) */
  notifyPrefs: jsonb("notify_prefs").$type<Record<string, boolean>>().notNull().default({}),
  /** secret for the personal ICS feed (generated on first visit to /profile) */
  calendarToken: text("calendar_token").unique(),
  calendarIncludePublicEvents: boolean("calendar_include_public_events").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const rooms = pgTable("rooms", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** null = unknown/unlimited (external rooms only) */
  sleeps: integer("sleeps").default(2),
  /** house = a room in the Palace; external = somewhere else friends stay (a friend's place, Airbnb, hotel) */
  kind: roomKind("kind").notNull().default("house"),
  /** Short PUBLIC label for external rooms, e.g. "Mia's place". Visitors see this and nothing else about it. */
  locationLabel: text("location_label"),
  /** Who may see address / hostContact / link (admins always can). See canSeeRoomDetails(). */
  detailsVisibility: roomDetailsVisibility("details_visibility").notNull().default("staying_guests"),
  address: text("address"),
  /** Admin-only, free text */
  hostContact: text("host_contact"),
  /** Admin-only, e.g. the Airbnb listing */
  link: text("link"),
  bedDescription: text("bed_description"),
  bathroom: text("bathroom"),
  dogFriendly: boolean("dog_friendly").notNull().default(false),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  kind: eventKind("kind").notNull().default("game_night"),
  startAt: ts("start_at").notNull(),
  endAt: ts("end_at").notNull(),
  expectedHeadcount: integer("expected_headcount"),
  description: text("description"),
  visibility: visibility("visibility").notNull().default("public"),
  status: eventStatus("status").notNull().default("confirmed"),
  proposedById: integer("proposed_by_id").references(() => users.id, { onDelete: "set null" }),
  // The event row is the series master; startAt/endAt describe the FIRST occurrence.
  recurrence: recurrenceKind("recurrence").notNull().default("none"),
  recurrenceEndsOn: date("recurrence_ends_on", { mode: "string" }),
  recurrenceCount: integer("recurrence_count"),
});

/** Per-occurrence exceptions to a recurring event: keyed by the occurrence's ORIGINAL start. */
export const eventOccurrenceOverrides = pgTable(
  "event_occurrence_overrides",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    originalStart: ts("original_start").notNull(),
    status: occurrenceStatus("status").notNull(),
    startAt: ts("start_at"),
    endAt: ts("end_at"),
    title: text("title"),
    description: text("description"),
    expectedHeadcount: integer("expected_headcount"),
  },
  (t) => [unique("event_occurrence_overrides_event_start_uq").on(t.eventId, t.originalStart)],
);

export const stays = pgTable("stays", {
  id: serial("id").primaryKey(),
  guestId: integer("guest_id").notNull().references(() => users.id),
  partnerGuestId: integer("partner_guest_id").references(() => users.id, { onDelete: "set null" }),
  roomId: integer("room_id").references(() => rooms.id, { onDelete: "set null" }),
  arriveAt: ts("arrive_at").notNull(),
  departAt: ts("depart_at").notNull(),
  status: stayStatus("status").notNull().default("requested"),
  visibility: visibility("visibility").notNull().default("public"),
  bringingDog: boolean("bringing_dog").notNull().default(false),
  dogCount: integer("dog_count").notNull().default(0),
  eventId: integer("event_id").references(() => events.id, { onDelete: "set null" }),
  eventOccurrenceStart: ts("event_occurrence_start"),
  pickupNeeded: boolean("pickup_needed").notNull().default(false),
  pickupDetails: text("pickup_details"),
  earlyCheckin: boolean("early_checkin").notNull().default(false),
  lateCheckout: boolean("late_checkout").notNull().default(false),
  dietaryNotes: text("dietary_notes"),
  plusOneNotes: text("plus_one_notes"),
  guestNotes: text("guest_notes"),
  hostNotes: text("host_notes"),
  /** guest requests: where they would like to stay */
  preferredRoomId: integer("preferred_room_id").references(() => rooms.id, { onDelete: "set null" }),
  staysElsewhere: boolean("stays_elsewhere").notNull().default(false),
  elsewhereLabel: text("elsewhere_label"),
  elsewhereAddress: text("elsewhere_address"),
  source: staySource("source").notNull().default("host"),
  decidedAt: ts("decided_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const stayChangeRequests = pgTable("stay_change_requests", {
  id: serial("id").primaryKey(),
  stayId: integer("stay_id").notNull().references(() => stays.id, { onDelete: "cascade" }),
  proposedArriveAt: ts("proposed_arrive_at"),
  proposedDepartAt: ts("proposed_depart_at"),
  proposedRoomId: integer("proposed_room_id").references(() => rooms.id, { onDelete: "set null" }),
  proposedCancel: boolean("proposed_cancel").notNull().default(false),
  note: text("note"),
  status: changeStatus("status").notNull().default("pending"),
  requestedById: integer("requested_by_id").references(() => users.id, { onDelete: "set null" }),
  decidedAt: ts("decided_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const hostAvailability = pgTable("host_availability", {
  id: serial("id").primaryKey(),
  kind: availabilityKind("kind").notNull(),
  startAt: ts("start_at").notNull(),
  endAt: ts("end_at").notNull(),
  note: text("note"),
});

export const eventAttendees = pgTable(
  "event_attendees",
  {
    eventId: integer("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    rsvp: rsvp("rsvp").notNull().default("yes"),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] })],
);

export const games = pgTable("games", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  kind: gameKind("kind").notNull().default("board"),
  minPlayers: integer("min_players"),
  maxPlayers: integer("max_players"),
  playTimeMinutes: integer("play_time_minutes"),
  complexity: integer("complexity"),
  tags: text("tags").array().notNull().default([]),
  description: text("description"),
  imageUrl: text("image_url"),
  bggId: integer("bgg_id"),
  location: text("location"),
  conditionNotes: text("condition_notes"),
  available: boolean("available").notNull().default(true),
  notes: text("notes"),
});

export const eventGames = pgTable(
  "event_games",
  {
    eventId: integer("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    gameId: integer("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.gameId] })],
);

export const gameRequests = pgTable("game_requests", {
  id: serial("id").primaryKey(),
  gameId: integer("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  requestedById: integer("requested_by_id").notNull().references(() => users.id),
  kind: gameRequestKind("kind").notNull(),
  stayId: integer("stay_id").references(() => stays.id, { onDelete: "set null" }),
  eventId: integer("event_id").references(() => events.id, { onDelete: "set null" }),
  forDate: date("for_date", { mode: "string" }),
  note: text("note"),
  decisionNote: text("decision_note"),
  status: gameRequestStatus("status").notNull().default("pending"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const cleaningTasks = pgTable("cleaning_tasks", {
  id: serial("id").primaryKey(),
  kind: taskKind("kind").notNull().default("custom"),
  title: text("title").notNull(),
  roomId: integer("room_id").references(() => rooms.id, { onDelete: "set null" }),
  stayId: integer("stay_id").references(() => stays.id, { onDelete: "set null" }),
  eventId: integer("event_id").references(() => events.id, { onDelete: "set null" }),
  dueAt: ts("due_at").notNull(),
  urgent: boolean("urgent").notNull().default(false),
  status: taskStatus("status").notNull().default("todo"),
  doneAt: ts("done_at"),
  notes: text("notes"),
  autoGenerated: boolean("auto_generated").notNull().default(false),
  autoKey: text("auto_key"),
  checklist: jsonb("checklist").$type<string[]>().notNull().default([]),
  checklistDone: jsonb("checklist_done").$type<number[]>().notNull().default([]),
});

export const supplyItems = pgTable("supply_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  category: supplyCategory("category").notNull().default("other"),
  quantity: integer("quantity").notNull().default(0),
  unit: text("unit"),
  lowThreshold: integer("low_threshold").notNull().default(0),
  location: text("location"),
  notes: text("notes"),
});

export const linenSets = pgTable("linen_sets", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  fitsRoomId: integer("fits_room_id").references(() => rooms.id, { onDelete: "set null" }),
  status: linenStatus("status").notNull().default("clean"),
  notes: text("notes"),
});

/** House-maintenance chores (admin-only). Separate from guest-driven cleaning_tasks. */
export const chores = pgTable("chores", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  area: text("area"),
  roomId: integer("room_id").references(() => rooms.id, { onDelete: "set null" }),
  category: choreCategory("category").notNull().default("cleaning"),
  /** null = anyone */
  assigneeUserId: integer("assignee_user_id").references(() => users.id, { onDelete: "set null" }),
  scheduleType: choreScheduleType("schedule_type").notNull().default("fixed"),
  // fixed schedules
  recurrence: choreRecurrence("recurrence"),
  /** weekdays 0=Sun..6=Sat (weekly) */
  weekdays: integer("weekdays").array().notNull().default([]),
  /** N for every_n_weeks / every_n_months; also the interval count for after_completion */
  intervalCount: integer("interval_count"),
  /** unit for after_completion */
  intervalUnit: choreIntervalUnit("interval_unit"),
  dayOfMonth: integer("day_of_month"),
  /** 1-4, or 5 = last (monthly_by_weekday) */
  weekOfMonth: integer("week_of_month"),
  monthOfYear: integer("month_of_year"),
  /** anchor for every_n_weeks / every_n_months (yyyy-MM-dd) */
  startDate: date("start_date"),
  // one_off
  dueDate: date("due_date"),
  /** months (1-12) in which the chore applies; empty = all year */
  activeMonths: integer("active_months").array().notNull().default([]),
  estimatedMinutes: integer("estimated_minutes"),
  avoidWhenGuests: boolean("avoid_when_guests").notNull().default(false),
  active: boolean("active").notNull().default(true),
  notes: text("notes"),
  snoozedUntil: ts("snoozed_until"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const choreCompletions = pgTable("chore_completions", {
  id: serial("id").primaryKey(),
  choreId: integer("chore_id").notNull().references(() => chores.id, { onDelete: "cascade" }),
  doneAt: ts("done_at").notNull().defaultNow(),
  doneByUserId: integer("done_by_user_id").references(() => users.id, { onDelete: "set null" }),
  note: text("note"),
  cost: numeric("cost", { precision: 10, scale: 2 }),
  /** "Skip this time": counts as handled for scheduling but not as work done or cost. */
  skipped: boolean("skipped").notNull().default(false),
  /** The scheduled day (yyyy-MM-dd) this completion satisfies; lets you finish a chore early. */
  forDate: date("for_date"),
});

/** "Also show to": specific people who may see a room's private details regardless of its visibility setting. */
export const roomDetailViewers = pgTable(
  "room_detail_viewers",
  {
    roomId: integer("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.userId] })],
);

/** Guest-portal RSVPs, per occurrence (one-off events use the event's own start). Replaces the old per-event event_attendees for new data. */
export const eventRsvps = pgTable(
  "event_rsvps",
  {
    id: serial("id").primaryKey(),
    eventId: integer("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    occurrenceStart: ts("occurrence_start").notNull(),
    rsvp: rsvp("rsvp").notNull().default("yes"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("event_rsvps_uq").on(t.eventId, t.userId, t.occurrenceStart)],
);

/** Conversation thread on a request. Visible only to admins and the guest (and partner) it concerns. */
export const requestComments = pgTable("request_comments", {
  id: serial("id").primaryKey(),
  subjectType: commentSubject("subject_type").notNull(),
  subjectId: integer("subject_id").notNull(),
  authorId: integer("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    readAt: ts("read_at"),
    /** makes sends idempotent: one row per (user, dedupeKey) */
    dedupeKey: text("dedupe_key"),
    emailedAt: ts("emailed_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("notifications_user_dedupe_uq").on(t.userId, t.dedupeKey)],
);

export const houseGuideSections = pgTable("house_guide_sections", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  visibility: guideVisibility("visibility").notNull().default("staying_guests"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Tiny action log used for per-user rate limiting of visitor creates. */
export const userActions = pgTable("user_actions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});
