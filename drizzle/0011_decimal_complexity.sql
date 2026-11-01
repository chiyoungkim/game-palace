ALTER TABLE "games" ALTER COLUMN "complexity" SET DATA TYPE numeric(3, 2);--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "complexity_refreshed" boolean DEFAULT false NOT NULL;