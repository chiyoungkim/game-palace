ALTER TYPE "public"."visibility" ADD VALUE 'admins_only';--> statement-breakpoint
CREATE TABLE "calendar_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"google_email" text,
	"refresh_token_enc" text NOT NULL,
	"scope" text,
	"calendar_id" text NOT NULL,
	"sync_token" text,
	"channel_id" text,
	"channel_token" text,
	"channel_resource_id" text,
	"channel_expires_at" timestamp with time zone,
	"include_chores" boolean DEFAULT true NOT NULL,
	"shared_with" text[] DEFAULT '{}' NOT NULL,
	"syncing_since" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"last_sync_ok" boolean,
	"last_error" text,
	"needs_reconnect" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_event_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"item_key" text NOT NULL,
	"google_event_id" text NOT NULL,
	"hash" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_links_key_uq" UNIQUE("item_key"),
	CONSTRAINT "calendar_event_links_gid_uq" UNIQUE("google_event_id")
);
--> statement-breakpoint
CREATE TABLE "calendar_outbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"reason" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "calendar_sync_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"direction" text NOT NULL,
	"action" text NOT NULL,
	"item_key" text,
	"detail" text,
	"ok" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_occurrence_overrides" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "host_availability" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_connections" ADD CONSTRAINT "calendar_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;