CREATE TABLE "applet_data" (
	"id" serial PRIMARY KEY NOT NULL,
	"applet_id" text NOT NULL,
	"user_id" integer NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applet_data_uq" UNIQUE("applet_id","user_id","key")
);
--> statement-breakpoint
ALTER TABLE "applet_data" ADD CONSTRAINT "applet_data_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "applet_data_user_idx" ON "applet_data" USING btree ("user_id","applet_id");