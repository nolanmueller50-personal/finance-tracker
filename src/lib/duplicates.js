// Finding transactions saved twice. Exact repeats are already skipped on import by their
// fingerprint; these catch the rest: the same charge written differently by the bank
// (pending vs posted, a CSV vs a PDF of the same account) or dated a few days apart,
// and a transaction typed in by hand that later arrives in a statement.
//
// Two transactions are a likely duplicate when they are in the same account, for the
// same amount, within a few days, from different imports (one bank file never lists a
// charge twice: two identical coffees in one file are two coffees), their descriptions
// look alike, and the files overlap there. With the very same description both files must
// cover both dates: that keeps two real coffees on Monday and Wednesday apart when the
// files meet on Tuesday (a file covering Monday would have listed Monday's coffee itself).
// A reworded description (pending, then posted; CSV vs PDF) needs only one file to cover
// the other's date, since a pending charge often sits at the very end of a statement.

import { merchantKey, normalizeDescription } from './merchant.js';

export const DUPLICATE_DAYS = 4;

const dayNumber = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000;
export const daysApart = (a, b) => Math.abs(dayNumber(a) - dayNumber(b));

const words = (text) => new Set(normalizeDescription(text).replace(/[^A-Z ]/g, ' ').split(' ').filter((w) => w.length >= 3));

/** How alike two bank descriptions are, 0 to 1 (1 only for the same text once case, spacing and * are ignored). */
export function descriptionSimilarity(a, b) {
  const na = normalizeDescription(a);
  const nb = normalizeDescription(b);
  if (na === nb) return 1;
  const ka = merchantKey(a);
  if (ka && ka === merchantKey(b)) return 0.9;
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return Math.min(0.85, shared / Math.min(wa.size, wb.size)); // only identical text counts as 1
}

const cents = (amount) => Math.round(Number(amount) * 100);

/**
 * How sure we are that `a` and `b` are the same transaction:
 *   'same'     same description (the date moved, or it came from another file)
 *   'similar'  descriptions share the store name or most words
 *   'possible' same amount within a day, but the descriptions don't look alike
 *   null       not a duplicate
 * Both must have account_id, date, amount, description.
 */
export function duplicateLevel(a, b, days = DUPLICATE_DAYS) {
  if (a.account_id !== b.account_id || cents(a.amount) !== cents(b.amount)) return null;
  const apart = daysApart(a.date, b.date);
  if (apart > days) return null;
  const sim = descriptionSimilarity(a.description, b.description);
  if (sim === 1) return 'same';
  if (sim >= 0.5) return 'similar';
  return apart <= 1 ? 'possible' : null;
}

const RANK = { same: 0, similar: 1, possible: 2 };

/** Pair items one-to-one, best matches first. candidates: [{ a, b, level, apart }] (a, b are keys). */
function pairUp(candidates) {
  candidates.sort((x, y) => RANK[x.level] - RANK[y.level] || x.apart - y.apart);
  const used = new Set();
  const out = [];
  for (const c of candidates) {
    if (used.has(c.a) || used.has(c.b)) continue;
    used.add(c.a);
    used.add(c.b);
    out.push(c);
  }
  return out;
}

/** How much someone has filled in on a transaction (kept in preference to a bare copy). */
const filledIn = (t) => (t.category_id ? 4 : 0) + (t.note ? 2 : 0) + (t.payee ? 1 : 0);

/**
 * Duplicates among saved transactions. Transactions from the same import never pair with
 * each other. Returns [{ keep, remove, level, apart, likely }] (likely: safe to remove
 * without looking; the rest are worth a look), keeping the one with
 * more filled in (category, note, short name), else the one imported first.
 * transactions need id, account_id, date, amount, description, import_batch_id; optional created_at.
 */
export function findDuplicates(transactions, { days = DUPLICATE_DAYS, includePossible = true } = {}) {
  const groups = new Map();
  for (const t of transactions) {
    const k = `${t.account_id}|${cents(t.amount)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const candidates = [];
  const byId = new Map(transactions.map((t) => [t.id, t]));
  // The dates each import covers (typed-in transactions have no import and could be any date).
  const range = new Map();
  for (const t of transactions) {
    if (!t.import_batch_id) continue;
    const r = range.get(t.import_batch_id);
    if (!r) range.set(t.import_batch_id, [t.date, t.date]);
    else { if (t.date < r[0]) r[0] = t.date; if (t.date > r[1]) r[1] = t.date; }
  }
  const covers = (batch, date) => { const r = batch && range.get(batch); return !r || (date >= r[0] && date <= r[1]); };
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length && daysApart(list[i].date, list[j].date) <= days; j++) {
        const a = list[i];
        const b = list[j];
        if (a.import_batch_id && a.import_batch_id === b.import_batch_id) continue;
        const level = duplicateLevel(a, b, days);
        if (!level || (level === 'possible' && !includePossible)) continue;
        const ab = covers(a.import_batch_id, b.date);
        const ba = covers(b.import_batch_id, a.date);
        const likely = level === 'same' ? ab && ba : level === 'similar' ? ab || ba : false;
        candidates.push({ a: a.id, b: b.id, level: likely ? level : 'possible', apart: daysApart(a.date, b.date), likely });
      }
    }
  }
  return pairUp(candidates).map(({ a, b, level, apart, likely }) => {
    const x = byId.get(a);
    const y = byId.get(b);
    const xFirst = filledIn(x) !== filledIn(y) ? filledIn(x) > filledIn(y)
      : (x.created_at || '') !== (y.created_at || '') ? (x.created_at || '') < (y.created_at || '') : x.date <= y.date;
    return xFirst ? { keep: x, remove: y, level, apart, likely } : { keep: y, remove: x, level, apart, likely };
  });
}

/**
 * Rows of a file about to be imported that are probably already saved under a slightly
 * different description or date. rows: [{ accountKey, date, amount, description, duplicate }]
 * (rows already marked duplicate are left alone); existing: saved transactions of those
 * accounts around the same dates that the file doesn't match exactly.
 * Only 'same' and 'similar' matches count, and a 'same' one only when the saved transaction
 * is inside the dates the file covers for that account (the file must list it somehow;
 * otherwise it is likely a real repeat purchase, like a coffee every other day).
 * Returns Map(rowIndex -> existing transaction).
 */
export function matchExisting(rows, existing, days = DUPLICATE_DAYS) {
  const span = new Map();
  for (const r of rows) {
    const x = span.get(r.accountKey);
    if (!x) span.set(r.accountKey, [r.date, r.date]);
    else { if (r.date < x[0]) x[0] = r.date; if (r.date > x[1]) x[1] = r.date; }
  }
  const inFile = (t) => { const x = span.get(t.account_id); return Boolean(x) && t.date >= x[0] && t.date <= x[1]; };
  const candidates = [];
  rows.forEach((r, i) => {
    if (r.duplicate) return;
    for (const t of existing) {
      const level = duplicateLevel({ ...r, account_id: r.accountKey }, t, days);
      if ((level === 'same' && inFile(t)) || level === 'similar') candidates.push({ a: `row:${i}`, b: `tx:${t.id}`, level, apart: daysApart(r.date, t.date), i, t });
    }
  });
  return new Map(pairUp(candidates).map((c) => [c.i, c.t]));
}

/** "2026-03-01" moved by n days. */
export function shiftDate(iso, n) {
  return new Date((dayNumber(iso) + n) * 86400000).toISOString().slice(0, 10);
}
