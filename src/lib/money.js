const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const pct1 = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

export const money = (n) => usd.format(Number(n) || 0);
export const money0 = (n) => usd0.format(Number(n) || 0);
export const percent = (n) => (Number.isFinite(n) ? pct1.format(n) : '—');

export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * Turn whatever a bank put in an amount cell into a number.
 * Handles "$1,234.56", "(12.34)", "12.34-", "-12.34", "12.34 DR", "1.234,56".
 * Returns null when the cell holds no number.
 */
export function parseAmount(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : null;
  let s = String(raw).trim().toUpperCase();
  if (!s) return null;

  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/\s*DR$/.test(s)) { negative = true; s = s.replace(/\s*DR$/, ''); }
  else if (/\s*CR$/.test(s)) { s = s.replace(/\s*CR$/, ''); }
  s = s.replace(/[$€£¥\s]/g, '').replace(/^USD|USD$/g, '');
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith('+')) { s = s.slice(1); }

  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s) || /^\d+,\d{2}$/.test(s)) {
    // European style: 1.234,56 or 12,50
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return round2(negative ? -n : n);
}
