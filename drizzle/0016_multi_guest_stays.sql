CREATE TABLE "stay_guests" (
	"id" serial PRIMARY KEY NOT NULL,
	"stay_id" integer NOT NULL,
	"user_id" integer,
	"guest_name" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "stay_guests_stay_user_uq" UNIQUE("stay_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "stay_guests" ADD CONSTRAINT "stay_guests_stay_id_stays_id_fk" FOREIGN KEY ("stay_id") REFERENCES "public"."stays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stay_guests" ADD CONSTRAINT "stay_guests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stay_guests_user_idx" ON "stay_guests" USING btree ("user_id");--> statement-breakpoint
INSERT INTO "stay_guests" ("stay_id", "user_id", "is_primary", "sort_order") SELECT "id", "guest_id", true, 0 FROM "stays";--> statement-breakpoint
INSERT INTO "stay_guests" ("stay_id", "user_id", "is_primary", "sort_order") SELECT "id", "partner_guest_id", false, 1 FROM "stays" WHERE "partner_guest_id" IS NOT NULL AND "partner_guest_id" <> "guest_id";
