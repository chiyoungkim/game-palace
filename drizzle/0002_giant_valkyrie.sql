CREATE TYPE "public"."occurrence_status" AS ENUM('cancelled', 'modified');--> statement-breakpoint
CREATE TYPE "public"."recurrence_kind" AS ENUM('none', 'weekly', 'every_2_weeks', 'monthly_by_weekday', 'monthly_by_date');--> statement-breakpoint
CREATE TABLE "event_occurrence_overrides" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"original_start" timestamp with time zone NOT NULL,
	"status" "occurrence_status" NOT NULL,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"title" text,
	"description" text,
	"expected_headcount" integer,
	CONSTRAINT "event_occurrence_overrides_event_start_uq" UNIQUE("event_id","original_start")
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "recurrence" "recurrence_kind" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "recurrence_ends_on" date;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "recurrence_count" integer;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "event_occurrence_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_occurrence_overrides" ADD CONSTRAINT "event_occurrence_overrides_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;