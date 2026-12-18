// Dates are kept as 'YYYY-MM-DD' strings everywhere so time zones never shift a day.

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

const pad = (n) => String(n).padStart(2, '0');

function build(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2200)) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1) return null; // e.g. Feb 30
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Excel stores dates as days since 1899-12-30. */
function fromExcelSerial(n) {
  if (!(n > 20000 && n < 80000)) return null;
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
  return build(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Parse a date cell. `format` is 'ymd', 'mdy' or 'dmy' and only matters for
 * all-number dates like 03/04/2026.
 */
export function parseDate(value, format = 'mdy') {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return build(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value === 'number') return fromExcelSerial(value);

  const s = String(value).trim().toUpperCase();
  let m;
  // 2026-12-03, 2026/12/03, 2026-12-03T10:00:00
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/))) return build(m[1], m[2], m[3]);
  // 20261203 (OFX style, may have a time after it)
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})(?:\d{0,6})?(?:\.\d+)?(?:\[.*\])?$/))) return build(m[1], m[2], m[3]);
  // 12/03/2026 or 03/12/26
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:$|\s)/))) {
    return format === 'dmy' ? build(m[3], m[2], m[1]) : build(m[3], m[1], m[2]);
  }
  // Dec 3, 2026 / December 03 2026
  if ((m = s.match(/^([A-Z]{3})[A-Z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})/))) {
    const mi = MONTHS.indexOf(m[1]);
    return mi < 0 ? null : build(m[3], mi + 1, m[2]);
  }
  // 3 Dec 2026 / 03-Dec-2026
  if ((m = s.match(/^(\d{1,2})[\s-]([A-Z]{3})[A-Z]*\.?[\s-,]+(\d{2,4})/))) {
    const mi = MONTHS.indexOf(m[2]);
    return mi < 0 ? null : build(m[3], mi + 1, m[1]);
  }
  return null;
}

/** Look at a column of date cells and decide whether 03/04 means March 4 or 3 April. */
export function detectDateFormat(values) {
  let dayFirst = false;
  let monthFirst = false;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const m = v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/);
    if (!m) continue;
    if (Number(m[1]) > 12) dayFirst = true;
    if (Number(m[2]) > 12) monthFirst = true;
  }
  return dayFirst && !monthFirst ? 'dmy' : 'mdy';
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const monthKey = (iso) => iso.slice(0, 7);

export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/** First day of the month after `key`, as an ISO date (exclusive upper bound). */
export const monthEndExclusive = (key) => `${addMonths(key, 1)}-01`;

export function monthLabel(key, short = false) {
  const [y, m] = key.split('-').map(Number);
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: short ? 'short' : 'long', timeZone: 'UTC' });
  return `${name} ${y}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
