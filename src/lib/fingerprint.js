import { normalizeDescription } from './merchant.js';

/**
 * Give each transaction a fingerprint so re-importing an overlapping statement
 * skips rows already saved. Identical rows in one file (two $13.90 charges on
 * the same day) get #0, #1, ... so both are kept, and a later file holding the
 * same two rows produces the same two fingerprints.
 *
 * rows: [{ date, amount, description }] -> same array order of strings.
 */
export function fingerprints(rows) {
  const seen = new Map();
  return rows.map((r) => {
    const base = `${r.date}|${Number(r.amount).toFixed(2)}|${normalizeDescription(r.description)}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return `${base}|${n}`;
  });
}
