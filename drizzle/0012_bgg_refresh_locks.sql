CREATE TABLE "bgg_refresh_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"total_games" integer DEFAULT 0 NOT NULL,
	"processed_games" integer DEFAULT 0 NOT NULL,
	"updated_games" integer DEFAULT 0 NOT NULL,
	"skipped_locked" integer DEFAULT 0 NOT NULL,
	"changes" jsonb,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "year_published" integer;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "bgg_sync" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "bgg_locked_fields" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "bgg_last_refreshed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "bgg_weekly_refresh" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "games" SET "bgg_sync" = true WHERE "bgg_id" IS NOT NULL;
