CREATE TABLE "bug_report_images" (
	"id" serial PRIMARY KEY NOT NULL,
	"bug_id" integer NOT NULL,
	"data" text NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bug_report_images" ADD CONSTRAINT "bug_report_images_bug_id_bug_reports_id_fk" FOREIGN KEY ("bug_id") REFERENCES "public"."bug_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bug_report_images_bug" ON "bug_report_images" USING btree ("bug_id","id");
--> statement-breakpoint
INSERT INTO "bug_report_images" ("bug_id", "data", "type")
SELECT "id", "image_data", "image_type" FROM "bug_reports"
WHERE "image_data" IS NOT NULL AND "image_type" IS NOT NULL
ORDER BY "id";
