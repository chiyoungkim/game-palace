CREATE TYPE "public"."error_source" AS ENUM('server', 'client', 'cron', 'sync', 'backup');--> statement-breakpoint
CREATE TABLE "app_errors" (
	"id" serial PRIMARY KEY NOT NULL,
	"fingerprint" text NOT NULL,
	"source" "error_source" DEFAULT 'server' NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"route" text,
	"user_id" integer,
	"count" integer DEFAULT 1 NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"last_alerted_at" timestamp with time zone,
	CONSTRAINT "app_errors_fingerprint_unique" UNIQUE("fingerprint")
);
--> statement-breakpoint
ALTER TABLE "app_errors" ADD CONSTRAINT "app_errors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;