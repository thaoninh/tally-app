-- Existing databases only: put the flat business categories under one business, "Business 1",
-- keeping every transaction filed under them.
INSERT INTO "categories" ("name", "kind", "area", "emoji", "sort_order")
	SELECT 'Business 1', 'group', 'business', '💼', 90
	WHERE EXISTS (SELECT 1 FROM "categories")
		AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c."kind" = 'group' AND c."area" = 'business')
		AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c."parent_id" IS NULL AND lower(c."name") = 'business 1');--> statement-breakpoint
UPDATE "categories" SET "parent_id" = (
		SELECT g."id" FROM "categories" g WHERE g."kind" = 'group' AND g."area" = 'business' ORDER BY g."id" LIMIT 1)
	WHERE "area" = 'business' AND "parent_id" IS NULL AND "kind" IN ('income', 'expense')
		AND EXISTS (SELECT 1 FROM "categories" g WHERE g."kind" = 'group' AND g."area" = 'business');--> statement-breakpoint
INSERT INTO "categories" ("name", "kind", "area", "emoji", "sort_order", "parent_id")
	SELECT 'Business income', 'income', 'business', '🧾', 0, g."id"
	FROM "categories" g
	WHERE g."kind" = 'group' AND g."area" = 'business'
		AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c."parent_id" = g."id" AND c."kind" = 'income');
