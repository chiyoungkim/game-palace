CREATE TYPE "public"."chore_category" AS ENUM('cleaning', 'maintenance', 'seasonal', 'yard', 'other');--> statement-breakpoint
CREATE TYPE "public"."chore_interval_unit" AS ENUM('days', 'weeks', 'months');--> statement-breakpoint
CREATE TYPE "public"."chore_recurrence" AS ENUM('daily', 'weekly', 'every_n_weeks', 'monthly_by_date', 'monthly_by_weekday', 'every_n_months', 'yearly');--> statement-breakpoint
CREATE TYPE "public"."chore_schedule_type" AS ENUM('fixed', 'after_completion', 'one_off');--> statement-breakpoint
CREATE TABLE "chore_completions" (
	"id" serial PRIMARY KEY NOT NULL,
	"chore_id" integer NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_by_user_id" integer,
	"note" text,
	"cost" numeric(10, 2),
	"skipped" boolean DEFAULT false NOT NULL,
	"for_date" date
);
--> statement-breakpoint
CREATE TABLE "chores" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"area" text,
	"room_id" integer,
	"category" "chore_category" DEFAULT 'cleaning' NOT NULL,
	"assignee_user_id" integer,
	"schedule_type" "chore_schedule_type" DEFAULT 'fixed' NOT NULL,
	"recurrence" "chore_recurrence",
	"weekdays" integer[] DEFAULT '{}' NOT NULL,
	"interval_count" integer,
	"interval_unit" "chore_interval_unit",
	"day_of_month" integer,
	"week_of_month" integer,
	"month_of_year" integer,
	"start_date" date,
	"due_date" date,
	"active_months" integer[] DEFAULT '{}' NOT NULL,
	"estimated_minutes" integer,
	"avoid_when_guests" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"snoozed_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "include_chores_in_calendar" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "chore_completions" ADD CONSTRAINT "chore_completions_chore_id_chores_id_fk" FOREIGN KEY ("chore_id") REFERENCES "public"."chores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chore_completions" ADD CONSTRAINT "chore_completions_done_by_user_id_users_id_fk" FOREIGN KEY ("done_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chores" ADD CONSTRAINT "chores_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chores" ADD CONSTRAINT "chores_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;