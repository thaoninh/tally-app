/** What a rule should match for this transaction: the merchant, or the bank description. */
export function ruleTextFor(row: { merchant: string | null; name: string }): string {
  if (row.merchant?.trim()) return row.merchant.trim();
  return row.name
    .replace(/\s+#?\d[\d-]*.*$/, '')
    .replace(/\s{2,}.*/, '')
    .trim()
    .slice(0, 60);
}

const VARIES = /venmo|zelle|paypal|cash ?app|apple cash|deposit|transfer|check #|atm|withdrawal/i;

/** "Always use this" starts ticked, except for payments that are different each time. */
export const rememberByDefault = (row: { merchant: string | null; name: string }): boolean =>
  !VARIES.test(`${row.merchant ?? ''} ${row.name}`);
