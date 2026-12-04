CREATE TABLE "card_perks" (
	"account_id" integer NOT NULL,
	"benefit_key" text NOT NULL,
	"using" boolean NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_perks_account_id_benefit_key_pk" PRIMARY KEY("account_id","benefit_key")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "card_product" text;--> statement-breakpoint
ALTER TABLE "card_perks" ADD CONSTRAINT "card_perks_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_perks" ADD CONSTRAINT "card_perks_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;