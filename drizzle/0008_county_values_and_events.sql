CREATE TABLE "app_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"details" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "county_value_cents" bigint;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "county_year" integer;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "county_address" text;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "county_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "county_error" text;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "value_source" text DEFAULT 'rentcast' NOT NULL;--> statement-breakpoint
-- Homes where you entered your own value keep using it.
UPDATE "home_details" SET "value_source" = 'manual' WHERE "manual_value_cents" IS NOT NULL;
