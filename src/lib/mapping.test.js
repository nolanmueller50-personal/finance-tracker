import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCsvText } from './importers/readFile.js';
import { findHeaderRow, guessMapping } from './importers/detect.js';
import { applyMapping } from './importers/normalize.js';
import { assignRole, columnRoles, missingRoles } from './importers/mapping.js';
import { endingBalanceFromRows } from './balances.js';

// Made-up statement laid out like a bank that has separate debit and credit columns,
// with debits written as negative numbers and a running balance.
const text = fs.readFileSync(new URL('../../e2e/fixtures/split-debit-credit.csv', import.meta.url), 'utf8');

function read(csv) {
  const rows = parseCsvText(csv);
  const h = findHeaderRow(rows);
  const mapping = guessMapping(rows[h], rows.slice(h + 1, h + 41));
  return { headers: rows[h], mapping, rows: applyMapping(rows.slice(h + 1), mapping).rows };
}

describe('separate debit and credit columns', () => {
  it('finds the columns', () => {
    const { headers, mapping } = read(text);
    const name = (k) => headers[mapping[k]];
    expect(mapping.amountMode).toBe('split');
    expect([name('date'), name('description'), name('debit'), name('credit'), name('balance'), name('checkNumber'), name('note')])
      .toEqual(['Date', 'Description', 'Amount Debit', 'Amount Credit', 'Balance', 'Check Number', 'Memo']);
  });

  it('reads money out as minus and money in as plus, matching the running balance', () => {
    const { rows } = read(text);
    expect(rows.map((r) => r.amount)).toEqual([1250, 0.45, -42.17, -650, -100, -31.5]);
    for (let i = 0; i + 1 < rows.length; i++) expect(Math.round((rows[i].balance - rows[i + 1].balance) * 100)).toBe(Math.round(rows[i].amount * 100));
    expect(rows.find((r) => r.amount === -650).note).toBe('December rent');
    expect(rows.find((r) => r.amount === -100).checkNumber).toBe('2031');
    expect(endingBalanceFromRows(rows)).toEqual({ amount: 3512.4, date: '2026-12-10' });
  });

  it('also works when the bank writes debits as positive numbers', () => {
    const positive = text.replace(/,-(\d+\.?\d*),,/g, ',$1,,');
    expect(positive).not.toBe(text);
    expect(read(positive).rows.map((r) => r.amount)).toEqual([1250, 0.45, -42.17, -650, -100, -31.5]);
  });
});

describe('matching columns', () => {
  const base = { date: 0, description: 1, amountMode: 'signed', amount: 2, type: -1, debit: -1, credit: -1, payee: -1, category: -1, checkNumber: -1, note: -1, account: -1, balance: -1 };

  it('gives each column one role and each role one column', () => {
    const m = assignRole(base, 1, 'date');
    expect(m.date).toBe(1);
    expect(m.description).toBe(-1);
    expect(missingRoles(m)).toEqual(['Description']);
    expect(columnRoles(m)).toEqual(new Map([[1, 'date'], [2, 'amount']]));
  });

  it('switches to separate money out / money in columns and back', () => {
    let m = assignRole(base, 3, 'debit');
    expect(m).toMatchObject({ amountMode: 'split', amount: -1, debit: 3 });
    expect(missingRoles(m)).toEqual([]);
    m = assignRole(m, 4, 'credit');
    expect(columnRoles(m).get(4)).toBe('credit');
    m = assignRole(m, 2, 'amount');
    expect(m).toMatchObject({ amountMode: 'signed', amount: 2, debit: -1, credit: -1 });
    m = assignRole(m, 5, 'type');
    expect(m).toMatchObject({ amountMode: 'type', amount: 2, type: 5 });
  });

  it('clears a column with "Not used" and says what is missing', () => {
    const m = assignRole(base, 2, '');
    expect(m.amount).toBe(-1);
    expect(missingRoles(m)).toEqual(['Amount (or Money out / Money in)']);
  });
});
