CREATE TABLE "merchant_flags" (
	"id" serial PRIMARY KEY NOT NULL,
	"match" text NOT NULL,
	"recurring" boolean DEFAULT false NOT NULL,
	"fixed_cost" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "recurring" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "fixed_cost" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_flags_match" ON "merchant_flags" USING btree (lower("match"));