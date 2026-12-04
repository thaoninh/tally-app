CREATE TABLE "loan_details" (
	"account_id" integer PRIMARY KEY NOT NULL,
	"lender" text,
	"rate_percent" double precision NOT NULL,
	"payment_cents" bigint NOT NULL,
	"escrow_cents" bigint DEFAULT 0 NOT NULL,
	"payment_day" integer DEFAULT 1 NOT NULL,
	"statement_balance_cents" bigint NOT NULL,
	"statement_date" date NOT NULL,
	"property_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "loan_details" ADD CONSTRAINT "loan_details_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_details" ADD CONSTRAINT "loan_details_property_id_categories_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;