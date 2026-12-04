DROP INDEX "categories_name";--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "parent_id" integer;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_parent_name" ON "categories" USING btree (coalesce("parent_id", 0),lower("name"));--> statement-breakpoint
-- Existing databases only: replace the old flat rental categories with Business investment properties.
DELETE FROM "categories"
	WHERE "area" = 'rental' AND "parent_id" IS NULL AND "kind" <> 'group'
		AND lower("name") IN ('rent received', 'security deposits', 'rental mortgage', 'rental repairs',
			'property management', 'property tax', 'rental insurance & hoa', 'rental utilities');--> statement-breakpoint
CREATE TEMP TABLE "investment_types" ("name" text, "kind" text, "emoji" text, "ord" integer);--> statement-breakpoint
INSERT INTO "investment_types" VALUES
	('Rent', 'income', '🏘️', 0),
	('Mortgage', 'expense', '🏦', 1),
	('Repairs & maintenance', 'expense', '🔧', 2),
	('Property management', 'expense', '🗝️', 3),
	('Property tax', 'expense', '📜', 4),
	('Insurance & HOA', 'expense', '🛡️', 5),
	('Utilities', 'expense', '💡', 6),
	('Other costs', 'expense', '📦', 7);--> statement-breakpoint
INSERT INTO "categories" ("name", "kind", "area", "emoji", "sort_order")
	SELECT p."name", 'group', 'rental', '🏠', 100 + p."ord"
	FROM (VALUES ('Property 1', 0), ('Property 2', 1)) AS p("name", "ord")
	WHERE EXISTS (SELECT 1 FROM "categories")
		AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c."kind" = 'group' AND c."area" = 'rental');--> statement-breakpoint
INSERT INTO "categories" ("name", "kind", "area", "emoji", "sort_order", "parent_id")
	SELECT t."name", t."kind", 'rental', t."emoji", t."ord", g."id"
	FROM "categories" g CROSS JOIN "investment_types" t
	WHERE g."kind" = 'group' AND g."area" = 'rental'
		AND NOT EXISTS (SELECT 1 FROM "categories" c WHERE c."parent_id" = g."id");--> statement-breakpoint
DROP TABLE "investment_types";
