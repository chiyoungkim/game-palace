CREATE TABLE "gpp_ledger" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"delta" integer NOT NULL,
	"kind" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" integer,
	"reversal_of" integer,
	"note" text,
	"created_by_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "preview_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"admin_id" integer,
	"target_user_id" integer,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chore_checklist_progress" ADD COLUMN "credited_user_id" integer;--> statement-breakpoint
ALTER TABLE "chore_completions" ADD COLUMN "credited_user_id" integer;--> statement-breakpoint
ALTER TABLE "chore_completions" ADD COLUMN "points_awarded" integer;--> statement-breakpoint
ALTER TABLE "chores" ADD COLUMN "points" integer;--> statement-breakpoint
ALTER TABLE "chores" ADD COLUMN "points_per_item" integer;--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD COLUMN "credited_user_id" integer;--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD COLUMN "points_awarded" integer;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "points_mode" text DEFAULT 'per_item' NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "default_points" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "gpp_allow_negative" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "gpp_cleaning_points" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "gpp_rewards" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gpp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gpp_ledger" ADD CONSTRAINT "gpp_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gpp_ledger" ADD CONSTRAINT "gpp_ledger_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_log" ADD CONSTRAINT "preview_log_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preview_log" ADD CONSTRAINT "preview_log_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gpp_ledger_user_idx" ON "gpp_ledger" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "chore_checklist_progress" ADD CONSTRAINT "chore_checklist_progress_credited_user_id_users_id_fk" FOREIGN KEY ("credited_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chore_completions" ADD CONSTRAINT "chore_completions_credited_user_id_users_id_fk" FOREIGN KEY ("credited_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD CONSTRAINT "cleaning_tasks_credited_user_id_users_id_fk" FOREIGN KEY ("credited_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;