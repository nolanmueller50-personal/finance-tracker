// Turn noisy bank descriptions into a short, stable "merchant key" that
// category rules can match on.
//   "WITHDRAWAL DEBIT CARD VISA DEBIT SAMS CLUB #6568 AMES IA" -> "SAMS CLUB"
//   "DEPOSIT ACH AERIALPLOT LLC TYPE: PAYROLL ID: 91388..."    -> "AERIALPLOT LLC"

export function normalizeDescription(text) {
  return String(text ?? '')
    .toUpperCase()
    .replace(/\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words banks put in front of the merchant name. Removed repeatedly from the start.
const PREFIXES = [
  /^RECURRING /,
  /^PREAUTHORIZED /,
  /^WITHDRAWAL /,
  /^DEPOSIT /,
  /^ADJUSTMENT /,
  /^DEBIT CARD (CREDIT VOUCHER )?/,
  /^CREDIT VOUCHER /,
  /^VISA DEBIT /,
  /^(VISA|MASTERCARD|MC) (PURCHASE|DEBIT|CREDIT) /,
  /^POS #?\d+ /,
  /^POS (PURCHASE |DEBIT )?/,
  /^(PURCHASE|CHECKCARD|CHECK CARD|DEBIT PURCHASE|CARD PURCHASE)( AUTHORIZED)?( ON \d{1,2}\/\d{1,2})? /,
  /^ACH (DEBIT |CREDIT )?/,
  /^ELECTRONIC (PAYMENT|DEPOSIT|WITHDRAWAL) /,
  /^ONLINE (PAYMENT|TRANSFER) (TO |FROM )?/,
  /^(SQ|TST|SP|PY|PP|IN|PAYPAL|DD|BT|IC|GOOGLE|APPLE PAY) (?=\S)/,
];

const US_STATES = new Set(
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR'.split(' '),
);

// Keys too generic to learn a rule from (every check would match "CHECK").
const GENERIC = new Set(['', 'CHECK', 'ATM', 'TRANSFER', 'WITHDRAWAL', 'DEPOSIT', 'PAYMENT', 'FEE', 'CASH', 'INTEREST', 'DEBIT', 'CREDIT', 'POS']);

export function merchantKey(description) {
  let s = normalizeDescription(description);

  let changed = true;
  while (changed) {
    changed = false;
    for (const p of PREFIXES) {
      const next = s.replace(p, '');
      if (next !== s) { s = next; changed = true; }
    }
  }

  // ACH style: "AERIALPLOT LLC TYPE: PAYROLL ID: ... CO: ..."
  const typeAt = s.search(/ (TYPE|ID|CO|ENTRY CLASS CODE|PPD ID|WEB ID|INDN|DES):/);
  if (typeAt > 0) s = s.slice(0, typeAt);

  // Stop at the first token after the first that looks like a store number,
  // phone number, reference code or address.
  const tokens = s.split(' ').filter(Boolean);
  const kept = [];
  for (const [i, t] of tokens.entries()) {
    if (i > 0 && (/\d/.test(t) || t.startsWith('#') || t.startsWith('('))) break;
    kept.push(t);
  }
  while (kept.length > 1 && US_STATES.has(kept[kept.length - 1])) kept.pop();

  const key = kept.slice(0, 5).join(' ').replace(/[^A-Z0-9]+$/, '');
  return GENERIC.has(key) || key.length < 3 ? '' : key;
}
