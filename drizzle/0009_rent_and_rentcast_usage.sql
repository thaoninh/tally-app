CREATE TABLE "rentcast_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "rent_cents" bigint;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "rent_low_cents" bigint;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "rent_high_cents" bigint;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "rent_address" text;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "rent_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "home_details" ADD COLUMN "rent_error" text;