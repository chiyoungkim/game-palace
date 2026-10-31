CREATE TYPE "public"."availability_kind" AS ENUM('away', 'not_hosting');--> statement-breakpoint
CREATE TYPE "public"."change_status" AS ENUM('pending', 'approved', 'declined');--> statement-breakpoint
CREATE TYPE "public"."event_kind" AS ENUM('game_night', 'dnd', 'party', 'activity', 'other');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('proposed', 'confirmed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."game_kind" AS ENUM('board', 'mtg_deck', 'video', 'other');--> statement-breakpoint
CREATE TYPE "public"."game_request_kind" AS ENUM('suggest', 'reserve');--> statement-breakpoint
CREATE TYPE "public"."game_request_status" AS ENUM('pending', 'approved', 'declined', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."linen_status" AS ENUM('clean', 'in_use', 'dirty');--> statement-breakpoint
CREATE TYPE "public"."rsvp" AS ENUM('yes', 'maybe', 'no');--> statement-breakpoint
CREATE TYPE "public"."stay_source" AS ENUM('host', 'guest');--> statement-breakpoint
CREATE TYPE "public"."stay_status" AS ENUM('requested', 'approved', 'declined', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."supply_category" AS ENUM('linens', 'toiletries', 'cleaning', 'kitchen', 'other');--> statement-breakpoint
CREATE TYPE "public"."task_kind" AS ENUM('turnover', 'pre_arrival_reset', 'post_event', 'laundry', 'restock', 'custom');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('todo', 'done', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('host', 'guest');--> statement-breakpoint
CREATE TYPE "public"."visibility" AS ENUM('public', 'private');--> statement-breakpoint
CREATE TABLE "cleaning_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "task_kind" DEFAULT 'custom' NOT NULL,
	"title" text NOT NULL,
	"room_id" integer,
	"stay_id" integer,
	"event_id" integer,
	"due_at" timestamp with time zone NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"status" "task_status" DEFAULT 'todo' NOT NULL,
	"done_at" timestamp with time zone,
	"notes" text,
	"auto_generated" boolean DEFAULT false NOT NULL,
	"auto_key" text,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checklist_done" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_attendees" (
	"event_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"rsvp" "rsvp" DEFAULT 'yes' NOT NULL,
	CONSTRAINT "event_attendees_event_id_user_id_pk" PRIMARY KEY("event_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "event_games" (
	"event_id" integer NOT NULL,
	"game_id" integer NOT NULL,
	CONSTRAINT "event_games_event_id_game_id_pk" PRIMARY KEY("event_id","game_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"kind" "event_kind" DEFAULT 'game_night' NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"expected_headcount" integer,
	"description" text,
	"visibility" "visibility" DEFAULT 'public' NOT NULL,
	"status" "event_status" DEFAULT 'confirmed' NOT NULL,
	"proposed_by_id" integer
);
--> statement-breakpoint
CREATE TABLE "game_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"game_id" integer NOT NULL,
	"requested_by_id" integer NOT NULL,
	"kind" "game_request_kind" NOT NULL,
	"stay_id" integer,
	"event_id" integer,
	"for_date" date,
	"note" text,
	"status" "game_request_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" "game_kind" DEFAULT 'board' NOT NULL,
	"min_players" integer,
	"max_players" integer,
	"play_time_minutes" integer,
	"complexity" integer,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"description" text,
	"image_url" text,
	"bgg_id" integer,
	"location" text,
	"condition_notes" text,
	"available" boolean DEFAULT true NOT NULL,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "host_availability" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" "availability_kind" NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "linen_sets" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"fits_room_id" integer,
	"status" "linen_status" DEFAULT 'clean' NOT NULL,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sleeps" integer DEFAULT 2 NOT NULL,
	"bed_description" text,
	"bathroom" text,
	"dog_friendly" boolean DEFAULT false NOT NULL,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"house_name" text DEFAULT 'The Game Palace' NOT NULL,
	"timezone" text DEFAULT 'America/New_York' NOT NULL,
	"max_occupancy" integer DEFAULT 8 NOT NULL,
	"max_dogs" integer DEFAULT 2 NOT NULL,
	"turnover_buffer_hours" integer DEFAULT 3 NOT NULL,
	"empty_room_reset_days" integer DEFAULT 14 NOT NULL,
	"ics_token" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stay_change_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"stay_id" integer NOT NULL,
	"proposed_arrive_at" timestamp with time zone,
	"proposed_depart_at" timestamp with time zone,
	"proposed_room_id" integer,
	"proposed_cancel" boolean DEFAULT false NOT NULL,
	"note" text,
	"status" "change_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stays" (
	"id" serial PRIMARY KEY NOT NULL,
	"guest_id" integer NOT NULL,
	"partner_guest_id" integer,
	"room_id" integer,
	"arrive_at" timestamp with time zone NOT NULL,
	"depart_at" timestamp with time zone NOT NULL,
	"status" "stay_status" DEFAULT 'requested' NOT NULL,
	"visibility" "visibility" DEFAULT 'public' NOT NULL,
	"bringing_dog" boolean DEFAULT false NOT NULL,
	"dog_count" integer DEFAULT 0 NOT NULL,
	"event_id" integer,
	"pickup_needed" boolean DEFAULT false NOT NULL,
	"pickup_details" text,
	"early_checkin" boolean DEFAULT false NOT NULL,
	"late_checkout" boolean DEFAULT false NOT NULL,
	"dietary_notes" text,
	"plus_one_notes" text,
	"guest_notes" text,
	"host_notes" text,
	"source" "stay_source" DEFAULT 'host' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supply_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category" "supply_category" DEFAULT 'other' NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"unit" text,
	"low_threshold" integer DEFAULT 0 NOT NULL,
	"location" text,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"role" "user_role" DEFAULT 'guest' NOT NULL,
	"phone" text,
	"partner_user_id" integer,
	"has_dog" boolean DEFAULT false NOT NULL,
	"dog_notes" text,
	"pet_allergy" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD CONSTRAINT "cleaning_tasks_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD CONSTRAINT "cleaning_tasks_stay_id_stays_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stays"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD CONSTRAINT "cleaning_tasks_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_attendees" ADD CONSTRAINT "event_attendees_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_attendees" ADD CONSTRAINT "event_attendees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_games" ADD CONSTRAINT "event_games_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_games" ADD CONSTRAINT "event_games_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_proposed_by_id_users_id_fk" FOREIGN KEY ("proposed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_requests" ADD CONSTRAINT "game_requests_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_requests" ADD CONSTRAINT "game_requests_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_requests" ADD CONSTRAINT "game_requests_stay_id_stays_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stays"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_requests" ADD CONSTRAINT "game_requests_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linen_sets" ADD CONSTRAINT "linen_sets_fits_room_id_rooms_id_fk" FOREIGN KEY ("fits_room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stay_change_requests" ADD CONSTRAINT "stay_change_requests_stay_id_stays_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stay_change_requests" ADD CONSTRAINT "stay_change_requests_proposed_room_id_rooms_id_fk" FOREIGN KEY ("proposed_room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_guest_id_users_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_partner_guest_id_users_id_fk" FOREIGN KEY ("partner_guest_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;