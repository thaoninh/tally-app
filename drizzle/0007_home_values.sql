CREATE TABLE "home_details" (
	"account_id" integer PRIMARY KEY NOT NULL,
	"address" text,
	"estimate_cents" bigint,
	"estimate_low_cents" bigint,
	"estimate_high_cents" bigint,
	"estimate_address" text,
	"estimated_at" timestamp with time zone,
	"estimate_error" text,
	"last_attempt_at" timestamp with time zone,
	"manual_value_cents" bigint,
	"manual_date" date
);
--> statement-breakpoint
ALTER TABLE "loan_details" ADD COLUMN "home_account_id" integer;--> statement-breakpoint
ALTER TABLE "home_details" ADD CONSTRAINT "home_details_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_details" ADD CONSTRAINT "loan_details_home_account_id_accounts_id_fk" FOREIGN KEY ("home_account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;