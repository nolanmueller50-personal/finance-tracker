import { detectDateFormat, parseDate } from '../dates.js';
import { parseAmount } from '../money.js';

const HEADER_WORDS = /date|desc|amount|debit|credit|memo|payee|detail|transaction|posted|balance|type|category|merchant|withdraw|deposit|reference|check|name|narrative/i;
const TYPE_WORDS = new Set(['debit', 'credit', 'dr', 'cr', 'd', 'c', 'withdrawal', 'deposit', 'dbt', 'crdt', 'expense', 'income']);

const cellText = (v) => (v === null || v === undefined ? '' : v instanceof Date ? 'date' : String(v).trim());

/** Find the row that holds the column names (banks often put a few info lines on top). */
export function findHeaderRow(rows) {
  let best = -1;
  let bestScore = 1;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const cells = rows[i].map(cellText).filter(Boolean);
    const words = cells.filter((c) => HEADER_WORDS.test(c) && parseAmount(c) === null && !parseDate(c)).length;
    if (words > bestScore) { best = i; bestScore = words; }
  }
  return best; // -1: the file has no header row
}

/** Normalised column names, used to recognise a bank's file layout next time. */
export function headerSignature(headers) {
  return headers.map((h) => String(h || '').toLowerCase().replace(/[^a-z0-9]+/g, '')).join('|');
}

const share = (values, test) => {
  const filled = values.filter((v) => cellText(v) !== '');
  return filled.length ? filled.filter(test).length / filled.length : 0;
};

/**
 * Guess which column is which. Returns a mapping object the import screen shows
 * for the user to confirm:
 * { date, description, amountMode: 'signed'|'type'|'split', amount, type, debit,
 *   credit, payee, category, checkNumber, note, account, balance, dateFormat, flipSign }
 * `account` is a column naming the account, in exports that hold several (Mint, Monarch…).
 * Column values are indexes, or -1 when not used.
 */
export function guessMapping(headers, sample) {
  const names = headers.map((h) => String(h || '').toLowerCase().trim());
  const col = (i) => sample.map((r) => r[i]);
  const used = new Set();
  const pick = (tests, accept = () => true) => {
    for (const t of tests) {
      const i = names.findIndex((n, idx) => !used.has(idx) && t.test(n) && accept(idx));
      if (i >= 0) { used.add(i); return i; }
    }
    return -1;
  };
  const isDateCol = (i) => share(col(i), (v) => parseDate(v, 'mdy') || parseDate(v, 'dmy')) > 0.6;
  const isNumberCol = (i) => share(col(i), (v) => parseAmount(v) !== null) > 0.8;
  const isTypeCol = (i) => share(col(i), (v) => TYPE_WORDS.has(cellText(v).toLowerCase())) > 0.8;

  const m = { date: -1, description: -1, amountMode: 'signed', amount: -1, type: -1, debit: -1, credit: -1, payee: -1, category: -1, checkNumber: -1, note: -1, account: -1, balance: -1, dateFormat: 'mdy', flipSign: false };

  m.date = pick([/^(transaction|trans|posted|posting|processed|booking) date$/, /^date$/, /date/], isDateCol);
  if (m.date < 0) {
    m.date = names.findIndex((_, i) => !used.has(i) && isDateCol(i));
    if (m.date >= 0) used.add(m.date);
  }

  m.type = pick([/credit or debit|debit or credit|^(type|transaction type|dr\/cr|cr\/dr|debit\/credit)$/], isTypeCol);
  const debit = pick([/^(debit|debits|withdrawal|withdrawals|money out|paid out|debit amount|amount debit|outflow|charges?)$/, /debit|withdraw/], isNumberCol);
  const credit = pick([/^(credit|credits|deposit|deposits|money in|paid in|credit amount|amount credit|inflow|payments?)$/, /credit|deposit/], isNumberCol);
  m.amount = pick([/^amount$/, /amount|value|sum/], isNumberCol);

  if (m.amount < 0 && debit >= 0 && credit >= 0) {
    m.amountMode = 'split'; m.debit = debit; m.credit = credit;
  } else {
    if (debit >= 0) used.delete(debit);
    if (credit >= 0) used.delete(credit);
    if (m.amount < 0) m.amount = debit >= 0 ? debit : credit;
    if (m.amount >= 0 && m.type >= 0) m.amountMode = 'type';
  }

  // The running balance after each transaction (used for net worth, not imported as a transaction).
  m.balance = pick([/^(running |account |ledger )?balance$/, /balance/], isNumberCol);
  // Only a column that names the account, not an account number.
  m.account = pick([/^(account|account name|account_name)$/], (i) => share(col(i), (v) => /[a-z]/i.test(cellText(v))) > 0.8);
  m.description = pick([/^description$/, /description|details|narrative|memo|payee|merchant|name/, /transaction/]);
  m.category = pick([/categor/]);
  m.payee = pick([/^(payee|merchant|label|transaction|name)$/]);
  m.checkNumber = pick([/check|cheque/]);
  m.note = pick([/note|memo/]);

  if (m.date >= 0) m.dateFormat = sample.every((r) => parseDate(r[m.date], 'ymd') && !/^\d{1,2}[-/.]/.test(cellText(r[m.date]))) ? 'ymd' : detectDateFormat(col(m.date));
  return m;
}

/** Credit-card exports often show purchases as positive numbers; guess that. */
export function guessFlip(mapping, sample, accountType) {
  if (mapping.amountMode !== 'signed' || mapping.amount < 0) return false;
  const nums = sample.map((r) => parseAmount(r[mapping.amount])).filter((n) => n !== null);
  const positive = nums.filter((n) => n > 0).length;
  return accountType === 'credit_card' && nums.length > 0 && positive / nums.length > 0.7;
}
