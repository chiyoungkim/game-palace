CREATE TABLE "backups" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"blob_url" text,
	"size" integer DEFAULT 0 NOT NULL,
	"row_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"schema_version" text,
	"status" text DEFAULT 'ok' NOT NULL,
	"error" text,
	"trigger" text DEFAULT 'daily' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backups_key_unique" UNIQUE("key")
);
