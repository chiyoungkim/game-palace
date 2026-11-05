ALTER TABLE "chore_completions" ADD COLUMN "auto_completed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cleaning_tasks" ADD COLUMN "auto_completed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "auto_complete_chores" boolean DEFAULT true NOT NULL;