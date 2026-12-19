import { parseDate } from '../dates.js';
import { parseAmount, round2 } from '../money.js';

const text = (v) => (v === null || v === undefined ? '' : v instanceof Date ? '' : String(v).trim());
const DEBIT_WORDS = /^(debit|dr|d|withdrawal|dbt|expense)$/i;

/**
 * Apply a column mapping to the data rows of a statement.
 * Money out is negative, money in is positive.
 * Returns { rows: [{ date, description, amount, payee, categoryName, checkNumber, note, accountName, balance, line }], errors: [{ line, reason }] }
 * `line` is the 1-based row number in the original file, for error messages.
 */
export function applyMapping(dataRows, mapping, firstLine = 1) {
  const rows = [];
  const errors = [];
  dataRows.forEach((r, i) => {
    const line = firstLine + i;
    if (!r || r.every((c) => text(c) === '' && !(c instanceof Date))) return; // blank row

    const date = parseDate(r[mapping.date], mapping.dateFormat);
    let amount = null;
    if (mapping.amountMode === 'split') {
      const out = parseAmount(r[mapping.debit]);
      const inn = parseAmount(r[mapping.credit]);
      if (out !== null || inn !== null) amount = round2((inn ? Math.abs(inn) : 0) - (out ? Math.abs(out) : 0));
    } else {
      amount = parseAmount(r[mapping.amount]);
      if (amount !== null && mapping.amountMode === 'type') {
        amount = DEBIT_WORDS.test(text(r[mapping.type])) ? -Math.abs(amount) : Math.abs(amount);
      }
      if (amount !== null && mapping.flipSign) amount = -amount;
    }

    const description = mapping.description >= 0 ? text(r[mapping.description]) : '';

    if (!date) { errors.push({ line, reason: `No readable date ("${text(r[mapping.date]) || 'empty'}")` }); return; }
    if (amount === null) { errors.push({ line, reason: 'No readable amount' }); return; }

    rows.push({
      line,
      date,
      amount,
      description: description || text(r[mapping.payee]) || '(no description)',
      payee: mapping.payee >= 0 ? text(r[mapping.payee]) : '',
      categoryName: mapping.category >= 0 ? text(r[mapping.category]) : '',
      checkNumber: mapping.checkNumber >= 0 ? text(r[mapping.checkNumber]) : '',
      note: mapping.note >= 0 && mapping.note !== mapping.description ? text(r[mapping.note]) : '',
      accountName: mapping.account >= 0 ? text(r[mapping.account]) : '',
      balance: mapping.balance >= 0 ? parseAmount(r[mapping.balance]) : null,
    });
  });
  return { rows, errors };
}
