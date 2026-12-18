ALTER TABLE "accounts" ADD COLUMN "not_duplicate_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "not_duplicate_reason" text;--> statement-breakpoint
ALTER TABLE "app_events" ADD COLUMN "dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "deleted_at" timestamp with time zone;