CREATE TABLE "assistant_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"text" text NOT NULL,
	"via" text NOT NULL,
	"tool" text NOT NULL,
	"draft" jsonb NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"undo" jsonb,
	"result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "assistant_requests" ADD CONSTRAINT "assistant_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_requests_user" ON "assistant_requests" USING btree ("user_id","created_at");