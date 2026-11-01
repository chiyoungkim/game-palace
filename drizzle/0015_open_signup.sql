ALTER TABLE "settings" ADD COLUMN "signup_mode" text DEFAULT 'invite_only' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "join_code" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "joined_via" text;