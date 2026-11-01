ALTER TYPE "public"."room_kind" ADD VALUE 'space';--> statement-breakpoint
CREATE TABLE "chore_checklist_progress" (
	"id" serial PRIMARY KEY NOT NULL,
	"chore_id" integer NOT NULL,
	"occurrence_key" text NOT NULL,
	"item_id" text NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_by_id" integer,
	CONSTRAINT "chore_checklist_progress_chore_id_occurrence_key_item_id_unique" UNIQUE("chore_id","occurrence_key","item_id")
);
--> statement-breakpoint
ALTER TABLE "chores" ADD COLUMN "checklist" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "floor" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "space_type" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "linked_space_ids" integer[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "turnover_checklist" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "turnover_checklist" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "pre_arrival_checklist" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "space_turnover_checklist" jsonb;--> statement-breakpoint
ALTER TABLE "chore_checklist_progress" ADD CONSTRAINT "chore_checklist_progress_chore_id_chores_id_fk" FOREIGN KEY ("chore_id") REFERENCES "public"."chores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chore_checklist_progress" ADD CONSTRAINT "chore_checklist_progress_done_by_id_users_id_fk" FOREIGN KEY ("done_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;