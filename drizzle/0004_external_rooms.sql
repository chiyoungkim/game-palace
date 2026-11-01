CREATE TYPE "public"."room_details_visibility" AS ENUM('admins_only', 'staying_guests', 'everyone_signed_in');--> statement-breakpoint
CREATE TYPE "public"."room_kind" AS ENUM('house', 'external');--> statement-breakpoint
CREATE TABLE "room_detail_viewers" (
	"room_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	CONSTRAINT "room_detail_viewers_room_id_user_id_pk" PRIMARY KEY("room_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "rooms" ALTER COLUMN "sleeps" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "kind" "room_kind" DEFAULT 'house' NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "location_label" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "details_visibility" "room_details_visibility" DEFAULT 'staying_guests' NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "host_contact" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "link" text;--> statement-breakpoint
ALTER TABLE "room_detail_viewers" ADD CONSTRAINT "room_detail_viewers_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_detail_viewers" ADD CONSTRAINT "room_detail_viewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;