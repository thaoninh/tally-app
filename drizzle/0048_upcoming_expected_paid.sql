CREATE TABLE "expected_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"date" date NOT NULL,
	"repeat" text DEFAULT 'none' NOT NULL,
	"created_by" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "paid_predictions" (
	"key" text NOT NULL,
	"due_on" date NOT NULL,
	"label" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paid_predictions_key_due_on_pk" PRIMARY KEY("key","due_on")
);
--> statement-breakpoint
ALTER TABLE "expected_items" ADD CONSTRAINT "expected_items_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;