ALTER TABLE "income_sources" ADD COLUMN "enabled_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "income_sources" ADD COLUMN "enabled_changed_by" text;--> statement-breakpoint
ALTER TABLE "income_sources" ADD CONSTRAINT "income_sources_enabled_changed_by_user_id_fk" FOREIGN KEY ("enabled_changed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;