CREATE TABLE "shared_card_feed" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"repo" text NOT NULL,
	"etag" text,
	"updated_on" text,
	"card_count" integer DEFAULT 0 NOT NULL,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "shared_card_products" (
	"key" text PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
