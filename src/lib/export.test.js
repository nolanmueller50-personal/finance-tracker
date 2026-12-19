import { describe, expect, it } from 'vitest';
import writeExcelFile from 'write-excel-file/node';
import readExcelFile from 'read-excel-file/node';
import * as fflate from 'fflate';
import { addCachedValues, buildWorkbook, colName, toWriteExcel } from './exportWorkbook.js';
import { analyzeWorkbook, checkAgainstSheet, readAccountList } from './importers/tracker.js';
import { DEFAULT_CATEGORIES, netWorth } from './finance.js';
import { balanceForAccount } from './balances.js';

// Made-up household data shaped like what the app loads.
const categories = [...DEFAULT_CATEGORIES, { name: 'Sam Payroll', kind: 'income' }].map((c, i) => ({ ...c, id: `c${i}` }));
const cat = (name) => categories.find((c) => c.name === name).id;
const accounts = [
  ['a1', 'Everyday Checking', 'checking'], ['a2', 'Rainy Day', 'savings'], ['a3', 'Work 401k', 'retirement'],
  ['a4', 'Brokerage', 'investment'], ['a5', 'Old HSA', 'hsa', true], ['a6', 'Cabin', 'property'],
  ['a7', 'Visa', 'credit_card'], ['a8', 'Cabin Mortgage', 'mortgage'],
].map(([id, name, type, archived = false]) => ({ id, name, type, archived }));
const snap = (id, date, balances, extra = {}) => ({ id, date, balances: new Map(Object.entries(balances)), ...extra });
const snapshots = [
  snap('s1', '2025-06-30', { a1: 900, a2: 2000, a3: 8000, a5: 400, a7: 300 }, { income_note: '61000' }),
  snap('s2', '2026-01-01', { a1: 1500, a2: 3000, a3: 10000, a4: 1200, a5: 0, a6: 90000, a7: 450.5, a8: 70000 }, { notes: 'Closed the HSA', goals: 'Save 10k' }),
  snap('s3', '2026-11-30', { a1: 2100.25, a2: 3500, a3: 12500, a4: 2000, a6: 92000, a7: 120, a8: 68000 }, { income_note: '65k + bonus' }),
];
const tx = (id, date, amount, category, extra = {}) => ({ id, account_id: 'a1', date, description: `MADE UP ${id}`, payee: '', amount, category_id: category ? cat(category) : null, note: '', ...extra });
const transactions = [
  tx('t1', '2026-09-03', -54.2, 'Groceries'), tx('t2', '2026-09-05', 2400, 'Sam Payroll'), tx('t3', '2026-10-09', -38.1, 'Gas'),
  tx('t4', '2026-10-12', 12.5, 'Groceries', { note: 'refund' }), tx('t5', '2026-11-15', -300, 'Investment'), tx('t6', '2026-11-19', 2400, 'Sam Payroll'),
  tx('t7', '2026-11-20', -500, 'Transfer'), tx('t8', '2026-11-22', -23.4, null),
];
const budgetItems = [
  { group_name: 'Income', name: 'Sam income', amount: 4800, category_id: cat('Sam Payroll') },
  { group_name: 'Home', name: 'Rent', amount: 1100, category_id: cat('Rent') },
  { group_name: 'Home', name: 'Power and water', amount: 150, category_id: cat('Utilities') },
  { group_name: 'Everyday', name: 'Food', amount: 400, category_id: cat('Groceries') },
  { group_name: 'Everyday', name: 'Odds and ends', amount: 50, category_id: null },
];
const data = { accounts, categories, snapshots, transactions, budgetItems, settings: { retirement_goal: 1000000 } };

async function exportAndRead() {
  const { sheets, cached } = toWriteExcel(buildWorkbook(data));
  const written = new Uint8Array(await writeExcelFile(sheets).toBuffer());
  const bytes = addCachedValues(written, cached, fflate);
  const read = await readExcelFile(Buffer.from(bytes));
  return read.map((s) => ({ name: s.sheet, rows: s.data }));
}

describe('export to Excel', () => {
  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(colName)).toEqual(['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('lays out the General tracking sheet like the original, newest first, with formulas', () => {
    const [general] = buildWorkbook(data);
    const labels = general.rows.map((r) => (typeof r[0] === 'object' ? r[0].value : r[0]));
    expect(labels).toEqual([
      'Date', 'Everyday Checking', 'Rainy Day', 'Total cash', 'Work 401k', 'Brokerage', 'Old HSA', 'Total investments',
      'Cabin', 'Total property', 'Visa', 'Total debt', 'Cabin Mortgage', 'Total mortgage',
      'Non property Net Worth', 'Total Net Worth', '$ Increase', '% Increase', '% to retirement', 'Retirement goal',
      'Salary / income', 'Notes', 'Goals for next year',
    ]);
    expect(general.rows[0].slice(1).map((d) => d.value.toISOString().slice(0, 10))).toEqual(['2026-11-30', '2026-01-01', '2025-06-30']);
    expect(general.rows[3][1]).toMatchObject({ f: 'SUM(B2:B3)', cached: 5600.25 });
    expect(general.rows[14][1]).toMatchObject({ f: 'B4+B8-B12', cached: 19980.25 });
    expect(general.rows[15][1]).toMatchObject({ f: 'B15+B10-B14', cached: 43980.25 });
    expect(general.rows[16][3]).toBe(null); // no older update to compare the oldest with
  });

  it('adds a month-by-category grid next to the transactions', () => {
    const tracking = buildWorkbook(data)[1];
    const row = (label) => tracking.rows.find((r) => r[10] === label || r[10]?.value === label);
    expect(tracking.rows[0].slice(10, 15).map((c) => (c.value instanceof Date ? c.value.toISOString().slice(0, 7) : c.value)))
      .toEqual(['Category', 'Total', '2026-11', '2026-10', '2026-09']);
    expect(row('Groceries')[13].cached).toBe(-12.5); // a refund lowers spending
    expect(row('Groceries')[11].cached).toBe(41.7);
    expect(row('Groceries')[12].f).toContain('SUMIFS($F:$F,$H:$H,$K');
    expect(row('Transfer')).toBeUndefined(); // moving money isn't counted
    expect(row('Total Income')[11].cached).toBe(4800);
    expect(row('NET Money')[11].cached).toBeCloseTo(4720.2, 2);
    expect(row('Left after investing')[11].cached).toBeCloseTo(4420.2, 2);
  });

  it('can be imported back in as a tracker without losing anything', async () => {
    const sheets = await exportAndRead();
    expect(sheets.map((s) => s.name)).toEqual(['General tracking', 'Transaction tracking', 'Budget', 'Accounts']);
    const found = analyzeWorkbook(sheets, '2026-12-19');

    expect(found.transactions).toMatchObject({ sheetName: 'Transaction tracking', count: 8 });

    const h = found.history;
    expect(h.dates).toEqual(['2026-11-30', '2026-01-01', '2025-06-30']);
    const accts = h.rows.filter((r) => r.kind === 'account');
    expect(accts.map((r) => r.label)).toEqual(accounts.map((a) => a.name));
    expect(h.earlier).toEqual([]);
    expect(h.goal).toBe(1000000);
    expect(h.rows.filter((r) => r.kind === 'text').map((r) => [r.field, r.texts])).toEqual([
      ['income_note', ['65k + bonus', '', '61000']],
      ['notes', ['', 'Closed the HSA', '']],
      ['goals', ['', 'Save 10k', '']],
    ]);

    // Types and closed accounts come back from the Accounts sheet.
    for (const a of accounts) expect(found.accountList.get(a.name.toLowerCase())).toEqual({ type: a.type, archived: a.archived });

    // The net worth rows (cached formula values) match what the accounts add up to.
    const withType = accts.map((r, i) => ({ id: String(i), type: found.accountList.get(r.label.toLowerCase()).type, values: r.values }));
    const nwOf = (j) => netWorth(new Map(withType.filter((a) => a.values[j] !== null).map((a) => [a.id, balanceForAccount(a.values[j], a.type)])), withType);
    expect(checkAgainstSheet(h, withType, nwOf)).toEqual([
      { label: 'Non property Net Worth', matched: 3, checked: 3, mismatches: [] },
      { label: 'Total Net Worth', matched: 3, checked: 3, mismatches: [] },
    ]);
    expect(nwOf(0)).toEqual(netWorth(snapshots[2].balances, accounts));

    expect(found.budget.lines).toEqual([
      { name: 'Sam income', amount: 4800, group: 'Income', category: 'Sam Payroll' },
      { name: 'Rent', amount: 1100, group: 'Home', category: 'Rent' },
      { name: 'Power and water', amount: 150, group: 'Home', category: 'Utilities' },
      { name: 'Food', amount: 400, group: 'Everyday', category: 'Groceries' },
      { name: 'Odds and ends', amount: 50, group: 'Everyday' },
    ]);
  });

  it('exports an empty login without errors', async () => {
    const empty = buildWorkbook({ accounts: [], categories, snapshots: [], transactions: [], budgetItems: [], settings: null });
    const { sheets } = toWriteExcel(empty);
    expect((await writeExcelFile(sheets).toBuffer()).length).toBeGreaterThan(1000);
  });

  it("doesn't take a transaction list with a Type column for an accounts sheet", () => {
    expect(readAccountList([['Account', 'Date', 'Type', 'Amount'], ['Checking', '1/2/2026', 'Debit', 5]])).toBe(null);
    expect(readAccountList([['Account', 'Type', 'Status'], ['Joint', 'Checking', 'Open'], ['Old card', 'Credit card', 'Closed']]))
      .toEqual(new Map([['joint', { type: 'checking', archived: false }], ['old card', { type: 'credit_card', archived: true }]]));
  });
});
