-- A transaction filed under Subscriptions is recurring. The trigger covers every way a category
-- gets set (bank sync, rules, imports, by hand, Ask Tally). It only fires when the category
-- changes, so unticking Recurring on a subscription afterwards sticks.
CREATE OR REPLACE FUNCTION subscriptions_are_recurring() RETURNS trigger AS $$
BEGIN
  IF NEW.category_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.category_id IS DISTINCT FROM OLD.category_id)
    AND EXISTS (SELECT 1 FROM categories c WHERE c.id = NEW.category_id AND lower(c.name) = 'subscriptions')
  THEN
    NEW.recurring := true;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER transactions_subscriptions_recurring
  BEFORE INSERT OR UPDATE OF category_id ON transactions
  FOR EACH ROW EXECUTE FUNCTION subscriptions_are_recurring();
--> statement-breakpoint
UPDATE transactions SET recurring = true
WHERE recurring = false
  AND category_id IN (SELECT id FROM categories WHERE lower(name) = 'subscriptions');
