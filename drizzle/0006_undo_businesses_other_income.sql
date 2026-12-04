-- Undo 0005: business categories go back to the top level (as before "Business 1"), keeping
-- every transaction and rule. Where a business was added and its type has the same name as one
-- already at the top level, its transactions and rules move to that one.
UPDATE "categories" SET "parent_id" = NULL
	WHERE "parent_id" = (SELECT g."id" FROM "categories" g WHERE g."kind" = 'group' AND g."area" = 'business' ORDER BY g."id" LIMIT 1)
		AND NOT EXISTS (
			SELECT 1 FROM "categories" top
			WHERE top."parent_id" IS NULL AND top."kind" <> 'group' AND lower(top."name") = lower("categories"."name"));--> statement-breakpoint
UPDATE "transactions" SET "category_id" = top."id"
	FROM "categories" c, "categories" top
	WHERE "transactions"."category_id" = c."id"
		AND c."parent_id" IN (SELECT "id" FROM "categories" WHERE "kind" = 'group' AND "area" = 'business')
		AND top."parent_id" IS NULL AND top."kind" <> 'group' AND lower(top."name") = lower(c."name");--> statement-breakpoint
UPDATE "rules" SET "category_id" = top."id"
	FROM "categories" c, "categories" top
	WHERE "rules"."category_id" = c."id"
		AND c."parent_id" IN (SELECT "id" FROM "categories" WHERE "kind" = 'group' AND "area" = 'business')
		AND top."parent_id" IS NULL AND top."kind" <> 'group' AND lower(top."name") = lower(c."name");--> statement-breakpoint
DELETE FROM "categories" c
	WHERE c."parent_id" IN (SELECT "id" FROM "categories" WHERE "kind" = 'group' AND "area" = 'business')
		AND EXISTS (
			SELECT 1 FROM "categories" top
			WHERE top."parent_id" IS NULL AND top."kind" <> 'group' AND lower(top."name") = lower(c."name"));--> statement-breakpoint
UPDATE "categories" SET "parent_id" = NULL
	WHERE "parent_id" IN (SELECT "id" FROM "categories" WHERE "kind" = 'group' AND "area" = 'business');--> statement-breakpoint
DELETE FROM "categories" WHERE "kind" = 'group' AND "area" = 'business';--> statement-breakpoint
-- Each investment property gets a second income type next to Rent.
INSERT INTO "categories" ("name", "kind", "area", "emoji", "sort_order", "parent_id")
	SELECT 'Other income', 'income', g."area", '💰', 0, g."id"
	FROM "categories" g
	WHERE g."kind" = 'group' AND g."area" = 'rental'
		AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c."parent_id" = g."id" AND lower(c."name") = 'other income');
