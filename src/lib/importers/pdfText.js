// Turning the text of a PDF bank or card statement into transaction rows.
// PDFs have no columns, only positioned words, so this is a best effort:
// the import screen shows a preview to check before anything is saved.

import { parseAmount, round2 } from '../money.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';

/**
 * Group positioned words ({ text, x, y, w, h }, PDF coordinates: y grows upward)
 * into lines of text, top to bottom. A wide gap between words (a column break)
 * becomes two spaces.
 */
export function itemsToLines(items) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const it of sorted) {
    const row = rows.at(-1);
    const tol = Math.max(2, (it.h || 10) * 0.45);
    if (row && Math.abs(row.y - it.y) <= tol) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  return rows.map(({ items: list }) => {
    list.sort((a, b) => a.x - b.x);
    let out = '';
    let end = null;
    for (const it of list) {
      const t = it.text.replace(/\s+/g, ' ');
      if (end !== null) {
        const gap = it.x - end;
        const size = it.h || 10;
        if (gap > size * 1.2) out += '  ';
        else if (gap > size * 0.15 && !out.endsWith(' ') && !t.startsWith(' ')) out += ' ';
      }
      out += t;
      end = it.x + (it.w || t.length * (it.h || 10) * 0.5);
    }
    return out.replace(/ {3,}/g, '  ').trim();
  }).filter(Boolean);
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const validDate = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31;

/** Every full date (with a year) written in the text, as ISO strings. */
function fullDates(text) {
  const found = [];
  for (const m of text.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/g)) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (validDate(y, Number(m[1]), Number(m[2]))) found.push(iso(y, Number(m[1]), Number(m[2])));
  }
  for (const m of text.matchAll(new RegExp(`\\b(${MONTH_RE})\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'gi'))) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    if (mo && validDate(Number(m[3]), mo, Number(m[2]))) found.push(iso(Number(m[3]), mo, Number(m[2])));
  }
  return found.filter((d) => d >= '2000-01-01' && d <= '2100-01-01');
}

const DATE_AT_START = new RegExp(`^(\\d{1,2})[/-](\\d{1,2})(?:[/-](\\d{4}|\\d{2}))?\\b|^(${MONTH_RE})\\s*(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`, 'i');
// An amount always has cents, so reference and card numbers aren't mistaken for money.
const AMOUNT = String.raw`(?:-\s?|\()?\$?\s?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\)?(?:\s?(?:CR|DR|-))?`;
const AMOUNTS_AT_END = new RegExp(`((?:\\s+${AMOUNT})+)\\s*$`, 'i');
const ONE_AMOUNT = new RegExp(AMOUNT, 'gi');

const CREDIT_HEADING = /deposit|credit|addition|money in|incoming|payments? received/i;
const DEBIT_HEADING = /withdrawal|debit|subtraction|checks? paid|purchase|charges|fees|money out|outgoing|card activity|spending/i;
const OPENING = /beginning balance|opening balance|previous balance|balance forward|starting balance/i;
const ENDING = /ending balance|closing balance|new balance|statement balance/i;
const SKIP = /ending balance|closing balance|new balance|^total|subtotal|daily balance|balance summary/i;

/** Parse "1,234.56", "(12.00)", "-$5.00", "12.00 CR"; returns { value, explicit } where explicit says the sign was written. */
function readAmount(token) {
  const t = token.trim();
  const credit = /CR$/i.test(t);
  const debit = /DR$/i.test(t);
  const negative = /^-|^\(|-$/.test(t);
  const n = Math.abs(parseAmount(t.replace(/\s?(CR|DR)$/i, '').replace(/-$/, '').replace(/^-\s/, '-')) ?? NaN);
  if (!Number.isFinite(n)) return null;
  if (credit) return { value: n, explicit: true };
  if (debit || negative) return { value: -n, explicit: true };
  return { value: n, explicit: false };
}

/**
 * Find transactions in the lines of a statement.
 * Returns { rows: [[date, description, amount]] (with a header row first), found,
 *   ending: { amount, date } | null } where ending is the statement's closing balance
 *   (its "Ending balance" line, else the running balance after the last transaction).
 * The sign of each amount comes from, in order: a sign written next to it,
 * the change in the running balance column, the section heading it sits under
 * ("Deposits" / "Withdrawals"), otherwise it's kept as printed.
 */
export function parseStatementLines(lines, today = new Date().toISOString().slice(0, 10)) {
  const all = lines.join('\n');
  const dates = fullDates(all).filter((d) => d <= addDays(today, 62)).sort();
  const end = dates.at(-1) || today;
  const endYear = Number(end.slice(0, 4));

  const yearFor = (m, d) => {
    let y = endYear;
    if (iso(y, m, d) > addDays(end, 40)) y -= 1;
    return y;
  };

  const out = [['Date', 'Description', 'Amount']];
  let section = 0; // +1 money in, -1 money out, 0 unknown
  let balance = null;
  let ending = null; // from an "Ending balance" line
  let running = null; // the running balance after the latest transaction
  // The statement's closing date: its latest full date, unless that is in the future.
  const closeDate = () => (end <= today ? end : out.slice(1).map((r) => r[0]).sort().at(-1) || today);

  for (const raw of lines) {
    const line = raw.replace(/\s{2,}/g, '  ').trim();
    const dm = line.match(DATE_AT_START);
    const am = line.match(AMOUNTS_AT_END);

    if (!dm) {
      // A heading or summary line.
      const words = line.replace(new RegExp(AMOUNT, 'gi'), '').trim();
      if (ENDING.test(words) && am && !ending) ending = readAmount(am[1].match(ONE_AMOUNT).at(-1))?.value ?? null;
      if (SKIP.test(words)) continue;
      if (OPENING.test(words) && am) {
        const vals = am[1].match(ONE_AMOUNT);
        balance = readAmount(vals.at(-1))?.value ?? balance;
      } else if (!am || words.length > 3) {
        if (CREDIT_HEADING.test(words) && !DEBIT_HEADING.test(words)) section = 1;
        else if (DEBIT_HEADING.test(words)) section = -1;
      }
      continue;
    }
    if (!am) continue;

    let y; let m; let d;
    if (dm[1]) {
      m = Number(dm[1]); d = Number(dm[2]);
      y = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : null;
    } else {
      m = MONTHS.indexOf(dm[4].slice(0, 3).toLowerCase()) + 1; d = Number(dm[5]);
      y = dm[6] ? Number(dm[6]) : null;
    }
    if (!validDate(2000, m, d)) continue;
    if (!y) y = yearFor(m, d);

    // Description: between the date(s) and the amounts. Many card statements print two dates.
    let desc = line.slice(dm[0].length, line.length - am[0].length);
    desc = desc.replace(DATE_AT_START, '').replace(/^\s+/, '');
    const second = desc.match(DATE_AT_START);
    if (second) desc = desc.slice(second[0].length);
    desc = desc.replace(/\s+/g, ' ').trim();

    const vals = am[1].match(ONE_AMOUNT).map(readAmount).filter(Boolean);
    if (!vals.length) continue;
    if (OPENING.test(desc)) { balance = vals.at(-1).value; continue; }
    if (ENDING.test(desc) && ending === null) ending = vals.at(-1).value;
    if (SKIP.test(desc) || !desc) continue;

    const amt = vals[0];
    const newBalance = vals.length >= 2 ? vals.at(-1).value : null;
    let value = amt.value;
    if (!amt.explicit) {
      if (newBalance !== null && balance !== null && Math.abs(Math.abs(newBalance - balance) - amt.value) < 0.005) {
        value = newBalance >= balance ? amt.value : -amt.value;
      } else if (section) {
        value = section * amt.value;
      }
    }
    if (newBalance !== null) {
      balance = newBalance;
      if (!running || iso(y, m, d) >= running.date) running = { amount: newBalance, date: iso(y, m, d) };
    }
    out.push([iso(y, m, d), desc, round2(value)]);
  }
  const closing = ending !== null ? { amount: round2(ending), date: closeDate() } : running && { amount: round2(running.amount), date: running.date };
  return { rows: out, found: out.length - 1, ending: out.length > 1 ? closing || null : null };
}

function addDays(isoDate, n) {
  const t = Date.UTC(Number(isoDate.slice(0, 4)), Number(isoDate.slice(5, 7)) - 1, Number(isoDate.slice(8, 10))) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
