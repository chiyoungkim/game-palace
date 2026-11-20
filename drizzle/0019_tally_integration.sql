CREATE TABLE "integration_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"direction" text NOT NULL,
	"endpoint" text NOT NULL,
	"status" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tally_access" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tally_person_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tally_linked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tally_status" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tally_error" text;