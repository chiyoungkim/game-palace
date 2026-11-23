CREATE TABLE "chore_dependencies" (
	"id" serial PRIMARY KEY NOT NULL,
	"chore_id" integer NOT NULL,
	"item_id" text,
	"depends_on_chore_id" integer NOT NULL,
	"depends_on_item_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_sync_log" ADD COLUMN "http_status" integer;--> statement-breakpoint
ALTER TABLE "calendar_sync_log" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "chore_dependencies" ADD CONSTRAINT "chore_dependencies_chore_id_chores_id_fk" FOREIGN KEY ("chore_id") REFERENCES "public"."chores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chore_dependencies" ADD CONSTRAINT "chore_dependencies_depends_on_chore_id_chores_id_fk" FOREIGN KEY ("depends_on_chore_id") REFERENCES "public"."chores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chore_dependencies_chore_idx" ON "chore_dependencies" USING btree ("chore_id");--> statement-breakpoint
CREATE INDEX "chore_dependencies_on_idx" ON "chore_dependencies" USING btree ("depends_on_chore_id");