-- Watchlist and ticker order become per person. Today's household rows are copied to everyone.
ALTER TABLE "watchlist" DROP CONSTRAINT "watchlist_pkey";--> statement-breakpoint
ALTER TABLE "watch_order" DROP CONSTRAINT "watch_order_list_symbol_pk";--> statement-breakpoint
ALTER TABLE "watchlist" ADD COLUMN "user_id" text;--> statement-breakpoint
ALTER TABLE "watch_order" ADD COLUMN "user_id" text;--> statement-breakpoint
INSERT INTO "watchlist" ("user_id", "symbol", "name", "created_at")
  SELECT u."id", w."symbol", w."name", w."created_at" FROM "watchlist" w CROSS JOIN "user" u WHERE w."user_id" IS NULL;--> statement-breakpoint
INSERT INTO "watch_order" ("user_id", "list", "symbol", "position")
  SELECT u."id", o."list", o."symbol", o."position" FROM "watch_order" o CROSS JOIN "user" u WHERE o."user_id" IS NULL;--> statement-breakpoint
DELETE FROM "watchlist" WHERE "user_id" IS NULL;--> statement-breakpoint
DELETE FROM "watch_order" WHERE "user_id" IS NULL;--> statement-breakpoint
ALTER TABLE "watchlist" ALTER COLUMN "user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "watch_order" ALTER COLUMN "user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "watchlist" ADD CONSTRAINT "watchlist_user_id_symbol_pk" PRIMARY KEY("user_id","symbol");--> statement-breakpoint
ALTER TABLE "watch_order" ADD CONSTRAINT "watch_order_user_id_list_symbol_pk" PRIMARY KEY("user_id","list","symbol");--> statement-breakpoint
ALTER TABLE "watchlist" ADD CONSTRAINT "watchlist_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_order" ADD CONSTRAINT "watch_order_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
