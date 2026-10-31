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
  primaryKey,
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
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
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
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const rooms = pgTable("rooms", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  sleeps: integer("sleeps").notNull().default(2),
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
});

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
  pickupNeeded: boolean("pickup_needed").notNull().default(false),
  pickupDetails: text("pickup_details"),
  earlyCheckin: boolean("early_checkin").notNull().default(false),
  lateCheckout: boolean("late_checkout").notNull().default(false),
  dietaryNotes: text("dietary_notes"),
  plusOneNotes: text("plus_one_notes"),
  guestNotes: text("guest_notes"),
  hostNotes: text("host_notes"),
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
