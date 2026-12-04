ALTER TABLE "receipts" ADD COLUMN "match_status" text;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "look_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "receipts_match_status" ON "receipts" USING btree ("match_status");--> statement-breakpoint
UPDATE "receipts" SET "match_status" = 'matched' WHERE "transaction_id" IS NOT NULL;--> statement-breakpoint
UPDATE "receipts" SET "match_status" = 'looking', "look_until" = now() + interval '3 days' WHERE "transaction_id" IS NULL;
