-- Rows loaded from the other app's export that a transfer rule (e.g. "American Express" →
-- Credit card payment) filed as a transfer, although the export called them income (a paycheck,
-- interest or other income deposited at that bank). File them as the export said. Rows you set
-- yourself are not touched.
UPDATE "transactions" AS t
SET "category_id" = target.id, "categorized_by" = 'auto'
FROM "categories" AS current_cat, "categories" AS target
WHERE t."source" = 'report'
  AND t."categorized_by" = 'rule'
  AND t."amount_cents" > 0
  AND current_cat.id = t."category_id"
  AND current_cat."kind" = 'transfer'
  AND target."parent_id" IS NULL
  AND target."kind" = 'income'
  AND lower(target."name") = CASE t."plaid_category"
    WHEN 'Paychecks' THEN 'paycheck'
    WHEN 'Interest' THEN 'interest & dividends'
    WHEN 'Other Income' THEN 'refunds & other income'
  END;
