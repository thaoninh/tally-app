CREATE TABLE "ai_suggestions" (
	"id" serial PRIMARY KEY NOT NULL,
	"topic" text NOT NULL,
	"fingerprint" text NOT NULL,
	"content" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ai_suggestions_lookup" ON "ai_suggestions" USING btree ("topic","fingerprint");--> statement-breakpoint
CREATE INDEX "ai_suggestions_created" ON "ai_suggestions" USING btree ("created_at");