CREATE TABLE "holding_overrides" (
	"account_id" integer NOT NULL,
	"security_id" integer NOT NULL,
	"quantity" double precision,
	"cost_basis_cents" bigint,
	"plaid_quantity" double precision NOT NULL,
	"plaid_cost_basis_cents" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holding_overrides_account_id_security_id_pk" PRIMARY KEY("account_id","security_id")
);
--> statement-breakpoint
ALTER TABLE "holding_overrides" ADD CONSTRAINT "holding_overrides_account_id_security_id_holdings_account_id_security_id_fk" FOREIGN KEY ("account_id","security_id") REFERENCES "public"."holdings"("account_id","security_id") ON DELETE cascade ON UPDATE no action;