-- At the user's request (2026-11-19): payroll deposits into the Amex Rewards Checking account
-- (••2684) from Jan 1 to Oct 15, 2026, which the other app's export called "Transfer", are
-- paychecks. Only report rows with the payroll description, $500 or more, and not set by hand.
UPDATE "transactions" AS t
SET "category_id" = pay.id, "categorized_by" = 'auto'
FROM "accounts" AS a, "categories" AS pay
WHERE a.id = t."account_id"
  AND a."mask" = '2684'
  AND a."plaid_item_id" IS NULL
  AND t."source" = 'report'
  AND t."plaid_category" = 'Transfer'
  AND t."name" = 'Online Transfer / Payment: Credit'
  AND t."amount_cents" >= 50000
  AND t."date" BETWEEN '2026-01-01' AND '2026-10-15'
  AND t."categorized_by" IS DISTINCT FROM 'user'
  AND pay."parent_id" IS NULL
  AND pay."kind" = 'income'
  AND lower(pay."name") = 'paycheck';
