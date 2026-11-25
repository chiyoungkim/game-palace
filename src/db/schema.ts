import {
  customType,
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
  index,
  unique,
  bigint,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** numeric(3,2) that reads back as a JS number (1.00-5.00). */
const complexity = customType<{ data: number; driverData: string }>({
  dataType: () => "numeric(3, 2)",
  toDriver: (v) => v.toFixed(2),
  fromDriver: (v) => Number(v),
});
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const pollKind = pgEnum("poll_kind", ["dates", "options"]);
export const pollAudience = pgEnum("poll_audience", ["everyone_signed_in", "selected"]);
export const pollStatus = pgEnum("poll_status", ["proposed", "open", "closed", "scheduled", "cancelled"]);
export const pollAnswer = pgEnum("poll_answer", ["yes", "if_need_be", "no"]);
export const errorSource = pgEnum("error_source", ["server", "client", "cron", "sync", "backup"]);
export const userRole = pgEnum("user_role", ["admin", "visitor"]);
export const stayStatus = pgEnum("stay_status", ["requested", "approved", "declined", "cancelled"]);
/** "admins_only" is used by events (imported from Google Calendar by default); every visitor filter requires === "public", so it fails closed. */
export const visibility = pgEnum("visibility", ["public", "private", "admins_only"]);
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
export const roomKind = pgEnum("room_kind", ["house", "external", "space"]);
export const roomDetailsVisibility = pgEnum("room_details_visibility", ["admins_only", "staying_guests", "everyone_signed_in"]);
export const guideVisibility = pgEnum("guide_visibility", ["everyone_signed_in", "staying_guests", "admins_only"]);
export const commentSubject = pgEnum("comment_subject", ["stay", "change", "game", "event", "poll"]);
export const favoriteCategory = pgEnum("favorite_category", ["snack", "drink", "food", "other"]);
export const mealSlot = pgEnum("meal_slot", ["breakfast", "lunch", "dinner", "snack", "other"]);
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
  /** one-time "refresh complexity to BGG exact values" prompt has been used */
  complexityRefreshed: boolean("complexity_refreshed").notNull().default(false),
  /** weekly automatic BGG refresh (daily cron refreshes ~1/7 of synced games); OFF unless the admin turns it on */
  bggWeeklyRefresh: boolean("bgg_weekly_refresh").notNull().default(false),
  /** GPP: per_item (each checklist item; a chore with none counts as one) or per_chore. Changing it affects future completions only. */
  pointsMode: text("points_mode").notNull().default("per_item"),
  defaultPoints: integer("default_points").notNull().default(10),
  gppAllowNegative: boolean("gpp_allow_negative").notNull().default(false),
  /** per cleaning-task-kind point overrides, e.g. { turnover: 25 } */
  gppCleaningPoints: jsonb("gpp_cleaning_points").$type<Record<string, number>>(),
  gppRewards: jsonb("gpp_rewards").$type<{ id: string; name: string; cost: number }[]>().notNull().default([]),
  /** editable checklists for generated cleaning tasks; null = built-in defaults */
  turnoverChecklist: jsonb("turnover_checklist").$type<string[] | null>(),
  preArrivalChecklist: jsonb("pre_arrival_checklist").$type<string[] | null>(),
  spaceTurnoverChecklist: jsonb("space_turnover_checklist").$type<string[] | null>(),
  /** Who may sign in with Google: invite_only (a user row must exist), join_link (or a valid joinCode), open (any verified Google account). New people are always visitors. */
  signupMode: text("signup_mode").notNull().default("invite_only"),
  /** secret carried in /login?join=<code>; regenerable. null until first needed. */
  joinCode: text("join_code"),
  timezone: text("timezone").notNull().default("America/New_York"),
  maxOccupancy: integer("max_occupancy").notNull().default(8),
  maxDogs: integer("max_dogs").notNull().default(2),
  turnoverBufferHours: integer("turnover_buffer_hours").notNull().default(3),
  emptyRoomResetDays: integer("empty_room_reset_days").notNull().default(14),
  icsToken: text("ics_token").notNull(),
  includeChoresInCalendar: boolean("include_chores_in_calendar").notNull().default(true),
  /** record a chore (or guest cleaning task) as done when every checklist item is ticked */
  autoCompleteChores: boolean("auto_complete_chores").notNull().default(true),
  // guest portal
  guestsCanChooseRoom: boolean("guests_can_choose_room").notNull().default(true),
  maxRequestNights: integer("max_request_nights").notNull().default(14),
  maxRequestAheadDays: integer("max_request_ahead_days").notNull().default(183),
  adminEmailRequests: boolean("admin_email_requests").notNull().default(true),
  adminEmailComments: boolean("admin_email_comments").notNull().default(true),
  adminEmailDigest: boolean("admin_email_digest").notNull().default(true),
  /** Kitchen: recurring grocery staples [{name, qty, unit, aisle, frequency: "weekly"|"biweekly"}] */
  staples: jsonb("staples").$type<{ name: string; qty: number | null; unit: string | null; aisle: string; frequency: "weekly" | "biweekly" }[]>().notNull().default([]),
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
  /** ADMIN ONLY. Never read by any visitor path (see tests/privacy-notes.test.ts). */
  adminNotes: text("admin_notes"),
  preferredRoomId: integer("preferred_room_id"),
  /** per-category email opt-out: { requests: false, ... } (missing = on) */
  notifyPrefs: jsonb("notify_prefs").$type<Record<string, boolean>>().notNull().default({}),
  /** secret for the personal ICS feed (generated on first visit to /profile) */
  calendarToken: text("calendar_token").unique(),
  calendarIncludePublicEvents: boolean("calendar_include_public_events").notNull().default(false),
  /** opted in to Game Palace Points (GPP). Admin-managed; hidden entirely for everyone else. */
  gppEnabled: boolean("gpp_enabled").notNull().default(false),
  /** null = added by an admin; "signup" = created themselves through open / join-link sign-up */
  joinedVia: text("joined_via"),
  /** Tally integration: this person has (or was given) a Tally account. See SPEC section K. */
  tallyAccess: boolean("tally_access").notNull().default(false),
  tallyPersonId: text("tally_person_id"),
  tallyLinkedAt: ts("tally_linked_at"),
  /** created | linked | exists | created_ghost | error */
  tallyStatus: text("tally_status"),
  tallyError: text("tally_error"),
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
  /** spaces (kitchen, bathrooms, yard…): optional grouping label, e.g. "Upstairs" */
  floor: text("floor"),
  /** bathroom | kitchen | living | bedroom | outdoor | utility | other */
  spaceType: text("space_type"),
  /** guest rooms: the spaces (e.g. a bathroom) whose turnover checklist rides along with this room's turnover */
  linkedSpaceIds: integer("linked_space_ids").array().notNull().default([]),
  /** null = use the default turnover checklist from settings */
  turnoverChecklist: jsonb("turnover_checklist").$type<string[] | null>(),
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
  updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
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
    updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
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

/**
 * Everyone on a stay: any number of people (capacity is only a suggestion). One row is the primary guest (mirrors stays.guest_id).
 * userId = a member; guestName = someone who is not in the system.
 */
export const stayGuests = pgTable(
  "stay_guests",
  {
    id: serial("id").primaryKey(),
    stayId: integer("stay_id").notNull().references(() => stays.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    guestName: text("guest_name"),
    isPrimary: boolean("is_primary").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [unique("stay_guests_stay_user_uq").on(t.stayId, t.userId), index("stay_guests_user_idx").on(t.userId)],
);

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
  updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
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
  complexity: complexity("complexity"),
  tags: text("tags").array().notNull().default([]),
  description: text("description"),
  imageUrl: text("image_url"),
  bggId: integer("bgg_id"),
  location: text("location"),
  conditionNotes: text("condition_notes"),
  available: boolean("available").notNull().default(true),
  notes: text("notes"),
  /** An expansion points at its base game; deleting the base just un-stacks it. */
  parentGameId: integer("parent_game_id").references((): AnyPgColumn => games.id, { onDelete: "set null" }),
  isExpansion: boolean("is_expansion").notNull().default(false),
  yearPublished: integer("year_published"),
  /** keep BGG-sourced fields in sync (refresh jobs only touch games with this on and a bggId) */
  bggSync: boolean("bgg_sync").notNull().default(false),
  /** registry keys (src/lib/bgg-fields.ts) the admin edited by hand: refresh never overwrites them */
  bggLockedFields: text("bgg_locked_fields").array().notNull().default([]),
  bggLastRefreshedAt: timestamp("bgg_last_refreshed_at", { withTimezone: true }),
});

export const bggRefreshRuns = pgTable("bgg_refresh_runs", {
  id: serial("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  /** running | done | stopped (BGG busy / out of time) | failed */
  status: text("status").notNull().default("running"),
  trigger: text("trigger").notNull().default("manual"),
  totalGames: integer("total_games").notNull().default(0),
  processedGames: integer("processed_games").notNull().default(0),
  updatedGames: integer("updated_games").notNull().default(0),
  skippedLocked: integer("skipped_locked").notNull().default(0),
  /** per-game diffs and per-field counts, see RunSummary in src/lib/bgg-refresh.ts */
  changes: jsonb("changes").$type<unknown>(),
  error: text("error"),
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
  /** Expansions the requester wants along with the base game */
  expansionIds: integer("expansion_ids").array().notNull().default([]),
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
  /** marked done automatically because every checklist item was ticked */
  autoCompleted: boolean("auto_completed").notNull().default(false),
  creditedUserId: integer("credited_user_id").references(() => users.id, { onDelete: "set null" }),
  pointsAwarded: integer("points_awarded"),
});

/** Game Palace Points ledger. Never edited: a correction is a new row (reversal). Balance = sum of delta. */
export const gppLedger = pgTable("gpp_ledger", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** + earn / - spend / +- adjust */
  delta: integer("delta").notNull(),
  kind: text("kind").$type<"earn" | "spend" | "adjust" | "reversal">().notNull(),
  sourceType: text("source_type").$type<"chore_completion" | "checklist_item" | "cleaning_task" | "manual">().notNull(),
  sourceId: integer("source_id"),
  /** for a reversal: the ledger row it undoes */
  reversalOf: integer("reversal_of"),
  note: text("note"),
  createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [index("gpp_ledger_user_idx").on(t.userId)]);

/** Who previewed the guest portal as whom (admin-only, read-only previews). */
export const previewLog = pgTable("preview_log", {
  id: serial("id").primaryKey(),
  adminId: integer("admin_id").references(() => users.id, { onDelete: "set null" }),
  targetUserId: integer("target_user_id").references(() => users.id, { onDelete: "set null" }),
  startedAt: ts("started_at").notNull().defaultNow(),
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
  /** GPP overrides: points for the whole chore (per_chore mode) / per checklist item (per_item mode); null = the default */
  points: integer("points"),
  pointsPerItem: integer("points_per_item"),
  avoidWhenGuests: boolean("avoid_when_guests").notNull().default(false),
  active: boolean("active").notNull().default(true),
  notes: text("notes"),
  snoozedUntil: ts("snoozed_until"),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** ordered checklist; progress per occurrence lives in chore_checklist_progress */
  checklist: jsonb("checklist").$type<{ id: string; text: string; spaceId?: number | null; points?: number }[]>().notNull().default([]),
});

/**
 * "Do after…": a chore (itemId null) or one of its checklist items should be done after another chore (dependsOnItemId null)
 * or one of that chore's items. Item ids live in the chores.checklist jsonb, so they are plain text here.
 */
export const choreDependencies = pgTable(
  "chore_dependencies",
  {
    id: serial("id").primaryKey(),
    choreId: integer("chore_id").notNull().references(() => chores.id, { onDelete: "cascade" }),
    itemId: text("item_id"),
    dependsOnChoreId: integer("depends_on_chore_id").notNull().references(() => chores.id, { onDelete: "cascade" }),
    dependsOnItemId: text("depends_on_item_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("chore_dependencies_chore_idx").on(t.choreId), index("chore_dependencies_on_idx").on(t.dependsOnChoreId)],
);

/** Which checklist items were ticked for ONE occurrence (occurrenceKey = its due date), so the next occurrence starts clean. */
export const choreChecklistProgress = pgTable(
  "chore_checklist_progress",
  {
    id: serial("id").primaryKey(),
    choreId: integer("chore_id").notNull().references(() => chores.id, { onDelete: "cascade" }),
    occurrenceKey: text("occurrence_key").notNull(),
    itemId: text("item_id").notNull(),
    doneAt: ts("done_at").notNull().defaultNow(),
    doneById: integer("done_by_id").references(() => users.id, { onDelete: "set null" }),
    /** who the tick's points went to (the person who ticked, or "Ticking as"); null = no one / paid by Done / before GPP */
    creditedUserId: integer("credited_user_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [unique().on(t.choreId, t.occurrenceKey, t.itemId)],
);

export const choreCompletions = pgTable("chore_completions", {
  id: serial("id").primaryKey(),
  choreId: integer("chore_id").notNull().references(() => chores.id, { onDelete: "cascade" }),
  doneAt: ts("done_at").notNull().defaultNow(),
  doneByUserId: integer("done_by_user_id").references(() => users.id, { onDelete: "set null" }),
  note: text("note"),
  cost: numeric("cost", { precision: 10, scale: 2 }),
  /** "Skip this time": counts as handled for scheduling but not as work done or cost. */
  skipped: boolean("skipped").notNull().default(false),
  /** who the points went to (null = no one) and how many this completion was worth when it was done */
  creditedUserId: integer("credited_user_id").references(() => users.id, { onDelete: "set null" }),
  pointsAwarded: integer("points_awarded"),
  /** recorded automatically because the last checklist item was ticked (unticking an item reopens it) */
  autoCompleted: boolean("auto_completed").notNull().default(false),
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

/** ADMIN ONLY: things a guest likes (for grocery runs). Never read by a visitor path. */
export const guestFavorites = pgTable("guest_favorites", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  category: favoriteCategory("category").notNull().default("snack"),
  item: text("item").notNull(),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export interface RecipeIngredient {
  name: string;
  qty: number | null;
  unit: string | null;
  aisle: string;
}

export const recipes = pgTable("recipes", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  servings: integer("servings").notNull().default(4),
  ingredients: jsonb("ingredients").$type<RecipeIngredient[]>().notNull().default([]),
  instructions: text("instructions"),
  link: text("link"),
  tags: text("tags").array().notNull().default([]),
});

export const mealPlanEntries = pgTable("meal_plan_entries", {
  id: serial("id").primaryKey(),
  date: date("date", { mode: "string" }).notNull(),
  slot: mealSlot("slot").notNull().default("dinner"),
  recipeId: integer("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
  freeText: text("free_text"),
  /** null = auto from the day's headcount */
  servings: integer("servings"),
  notes: text("notes"),
});

export const groceryLists = pgTable("grocery_lists", {
  id: serial("id").primaryKey(),
  weekStart: date("week_start", { mode: "string" }).notNull().unique(),
  includeNearby: boolean("include_nearby").notNull().default(false),
  includeRsvp: boolean("include_rsvp").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const groceryItems = pgTable("grocery_items", {
  id: serial("id").primaryKey(),
  listId: integer("list_id").notNull().references(() => groceryLists.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  qty: numeric("qty", { mode: "number" }),
  unit: text("unit"),
  aisle: text("aisle").notNull().default("other"),
  sources: jsonb("sources").$type<string[]>().notNull().default([]),
  checked: boolean("checked").notNull().default(false),
  manual: boolean("manual").notNull().default(false),
  sourceKey: text("source_key"),
});

/** ADMIN ONLY: grouped application errors (one row per fingerprint). Never stores bodies, cookies or tokens. */
export const appErrors = pgTable("app_errors", {
  id: serial("id").primaryKey(),
  fingerprint: text("fingerprint").notNull().unique(),
  source: errorSource("source").notNull().default("server"),
  message: text("message").notNull(),
  stack: text("stack"),
  route: text("route"),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  count: integer("count").notNull().default(1),
  firstSeen: ts("first_seen").notNull().defaultNow(),
  lastSeen: ts("last_seen").notNull().defaultNow(),
  resolvedAt: ts("resolved_at"),
  lastAlertedAt: ts("last_alerted_at"),
});

/** ADMIN ONLY: metadata for encrypted database backups. The blob URL is server-side only and never sent to a browser. */
export const backups = pgTable("backups", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  blobUrl: text("blob_url"),
  size: integer("size").notNull().default(0),
  rowCounts: jsonb("row_counts").$type<Record<string, number>>().notNull().default({}),
  schemaVersion: text("schema_version"),
  status: text("status").notNull().default("ok"),
  error: text("error"),
  trigger: text("trigger").notNull().default("daily"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Doodle-style polls. Visibility is enforced in src/lib/polls-data.ts (selected-audience polls are invisible to non-invitees). */
export const polls = pgTable("polls", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  kind: pollKind("kind").notNull().default("dates"),
  eventKind: eventKind("event_kind").notNull().default("game_night"),
  locationNote: text("location_note"),
  createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
  audience: pollAudience("audience").notNull().default("everyone_signed_in"),
  deadline: ts("deadline"),
  status: pollStatus("status").notNull().default("open"),
  resultEventId: integer("result_event_id").references(() => events.id, { onDelete: "set null" }),
  resultText: text("result_text"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const pollOptions = pgTable("poll_options", {
  id: serial("id").primaryKey(),
  pollId: integer("poll_id").notNull().references(() => polls.id, { onDelete: "cascade" }),
  startAt: ts("start_at"),
  endAt: ts("end_at"),
  label: text("label"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const pollInvitees = pgTable(
  "poll_invitees",
  {
    pollId: integer("poll_id").notNull().references(() => polls.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.pollId, t.userId] })],
);

export const pollVotes = pgTable(
  "poll_votes",
  {
    id: serial("id").primaryKey(),
    pollId: integer("poll_id").notNull().references(() => polls.id, { onDelete: "cascade" }),
    optionId: integer("option_id").notNull().references(() => pollOptions.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    answer: pollAnswer("answer").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("poll_votes_option_user_uq").on(t.optionId, t.userId)],
);

/** The one connected Google account (an admin) and its "Game Palace" secondary calendar. Refresh token is AES-256-GCM encrypted. */
export const calendarConnections = pgTable("calendar_connections", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  googleEmail: text("google_email"),
  refreshTokenEnc: text("refresh_token_enc").notNull(),
  scope: text("scope"),
  calendarId: text("calendar_id").notNull(),
  syncToken: text("sync_token"),
  channelId: text("channel_id"),
  channelToken: text("channel_token"),
  channelResourceId: text("channel_resource_id"),
  channelExpiresAt: ts("channel_expires_at"),
  includeChores: boolean("include_chores").notNull().default(true),
  sharedWith: text("shared_with").array().notNull().default([]),
  syncingSince: ts("syncing_since"),
  lastSyncAt: ts("last_sync_at"),
  lastSyncOk: boolean("last_sync_ok"),
  lastError: text("last_error"),
  needsReconnect: boolean("needs_reconnect").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Maps an app item (stay / event occurrence / away block / chore day) to its Google event; `hash` is what Google is known to hold. */
export const calendarEventLinks = pgTable(
  "calendar_event_links",
  {
    id: serial("id").primaryKey(),
    itemKey: text("item_key").notNull(),
    googleEventId: text("google_event_id").notNull(),
    hash: text("hash").notNull(),
    syncedAt: ts("synced_at").notNull().defaultNow(),
  },
  (t) => [unique("calendar_event_links_key_uq").on(t.itemKey), unique("calendar_event_links_gid_uq").on(t.googleEventId)],
);

/** Reconcile requests queued by app changes; processed right after the action, and retried by the daily job / "Sync now". */
export const calendarOutbox = pgTable("calendar_outbox", {
  id: serial("id").primaryKey(),
  reason: text("reason"),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: ts("created_at").notNull().defaultNow(),
  processedAt: ts("processed_at"),
});

export const calendarSyncLog = pgTable("calendar_sync_log", {
  id: serial("id").primaryKey(),
  at: ts("at").notNull().defaultNow(),
  direction: text("direction").notNull(),
  action: text("action").notNull(),
  itemKey: text("item_key"),
  detail: text("detail"),
  ok: boolean("ok").notNull().default(true),
  /** for failures from Google: the HTTP status and Google's reason ("duplicate", "notFound", "rateLimitExceeded") */
  httpStatus: integer("http_status"),
  reason: text("reason"),
});

/* ---------------- Claude connector (MCP) ---------------- */

/** OAuth clients registered dynamically (public clients: PKCE, no secret). */
export const oauthClients = pgTable("oauth_clients", {
  id: serial("id").primaryKey(),
  clientId: text("client_id").notNull().unique(),
  clientName: text("client_name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Authorization codes: only the SHA-256 of the code is stored; single use, short-lived. */
export const oauthCodes = pgTable("oauth_codes", {
  id: serial("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  clientId: text("client_id").notNull(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  resource: text("resource").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** One row per issued access/refresh pair. Only hashes are stored. `familyId` ties a rotation chain together. */
export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: serial("id").primaryKey(),
    familyId: text("family_id").notNull(),
    accessHash: text("access_hash").notNull().unique(),
    refreshHash: text("refresh_hash").notNull().unique(),
    clientId: text("client_id").notNull(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    accessExpiresAt: ts("access_expires_at").notNull(),
    refreshExpiresAt: ts("refresh_expires_at").notNull(),
    /** set when this pair was exchanged for a newer one (rotation) */
    rotatedAt: ts("rotated_at"),
    revokedAt: ts("revoked_at"),
    lastUsedAt: ts("last_used_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("oauth_tokens_user_idx").on(t.userId), index("oauth_tokens_family_idx").on(t.familyId)],
);

/** Every tool call made through the connector (reads and writes). Args are truncated summaries, never secrets. */
export const mcpAuditLog = pgTable(
  "mcp_audit_log",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    clientId: text("client_id"),
    tokenId: integer("token_id"),
    tool: text("tool").notNull(),
    write: boolean("write").notNull().default(false),
    argsSummary: text("args_summary").notNull().default(""),
    result: text("result").$type<"ok" | "error">().notNull(),
    detail: text("detail"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("mcp_audit_token_idx").on(t.tokenId, t.createdAt)],
);

/** Calls to and from Tally (status only, never bodies). Pruned to the newest rows by the app. */
export const integrationLog = pgTable("integration_log", {
  id: serial("id").primaryKey(),
  direction: text("direction").notNull(),
  endpoint: text("endpoint").notNull(),
  status: integer("status").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Private per-user data for tools ("applets"): one JSON object per (applet, user, key). Never readable by anyone else, admins included. */
export const appletData = pgTable(
  "applet_data",
  {
    id: serial("id").primaryKey(),
    appletId: text("applet_id").notNull(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").$type<Record<string, unknown>>().notNull(),
    version: integer("version").notNull().default(1),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("applet_data_uq").on(t.appletId, t.userId, t.key), index("applet_data_user_idx").on(t.userId, t.appletId)],
);

/* ---------------- Brain (admin notes) and the house assistant ---------------- */

/** tsvector column type (read back as text; never selected by the app, only matched against). */
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/**
 * Quick-capture notes for the admins ("braindump"). `visibility` reuses the house-guide enum and means the same thing:
 * admins_only (default, never shown to a visitor), staying_guests, everyone_signed_in.
 * `search` is generated (title weight A, body B, tags C) and indexed with GIN; brain_tags_text() is an IMMUTABLE wrapper
 * (array_to_string alone is only STABLE, which Postgres refuses inside a generated column).
 */
export const brainNotes = pgTable(
  "brain_notes",
  {
    id: serial("id").primaryKey(),
    title: text("title"),
    body: text("body").notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    visibility: guideVisibility("visibility").notNull().default("admins_only"),
    pinned: boolean("pinned").notNull().default(false),
    createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    archivedAt: ts("archived_at"),
    search: tsvector("search").generatedAlwaysAs(
      sql`setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(body, '')), 'B') || setweight(to_tsvector('english', brain_tags_text(tags)), 'C')`,
    ),
  },
  (t) => [index("brain_notes_search_idx").using("gin", t.search), index("brain_notes_updated_idx").on(t.updatedAt)],
);

/** Saved filters on /brain, shared by every admin. */
export const brainTabs = pgTable("brain_tabs", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  query: text("query").notNull().default(""),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  visibility: guideVisibility("visibility"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const chatActionStatus = pgEnum("chat_action_status", ["pending", "executed", "declined", "expired", "failed"]);

export const chatConversations = pgTable(
  "chat_conversations",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New chat"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("chat_conversations_user_idx").on(t.userId, t.updatedAt)],
);

/** One Anthropic message per row: `content` is the array of content blocks exactly as the API takes them. */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    conversationId: integer("conversation_id").notNull().references(() => chatConversations.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: jsonb("content").$type<unknown[]>().notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("chat_messages_conv_idx").on(t.conversationId, t.id)],
);

/**
 * A write the assistant proposed. Nothing runs until the person confirms; this table is also the audit trail
 * of what the assistant changed (shown to admins).
 */
export const chatActions = pgTable(
  "chat_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: integer("conversation_id").notNull().references(() => chatConversations.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    toolUseId: text("tool_use_id").notNull(),
    tool: text("tool").notNull(),
    args: jsonb("args").$type<Record<string, unknown>>().notNull(),
    summary: text("summary").notNull(),
    status: chatActionStatus("status").notNull().default("pending"),
    result: jsonb("result").$type<unknown>(),
    createdAt: ts("created_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
    expiresAt: ts("expires_at").notNull(),
  },
  (t) => [index("chat_actions_conv_idx").on(t.conversationId, t.status), index("chat_actions_created_idx").on(t.createdAt)],
);

/** Every model call, with its cost in millionths of a US dollar. Summed per calendar month for the budget. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
    feature: text("feature").$type<"chat" | "autotag">().notNull(),
    conversationId: integer("conversation_id").references(() => chatConversations.id, { onDelete: "set null" }),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("ai_usage_created_idx").on(t.createdAt)],
);
