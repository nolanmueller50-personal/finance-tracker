// Makes e2e/fixtures/sibling-tracker.xlsx: a made-up Excel tracker laid out like a
// home-made workbook (balance history grid, transactions sheet, budget list).
//   node e2e/make-tracker-fixture.mjs
import path from 'node:path';
import writeExcelFile from 'write-excel-file/node';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const D = (iso) => ({ value: new Date(`${iso}T00:00:00Z`), format: 'm/d/yyyy' });

const general = [
  ['Date', D('2025-01-01'), D('2025-07-01'), D('2026-01-01'), D('2026-11-30'), D('2027-06-30')],
  ['Checking', null, 1200, 1500, 2100, 2100],
  ['Savings', null, 3000, 3500, 4000, 4000],
  ['Total "cash"', 3900, 4200, 5000, 6100, 6100],
  ['401k', null, 10000, 12000, 15000, 15000],
  ['Roth IRA', null, 5000, 6000, 7000, 7000],
  ['Others', null, 0, 0, 0, 0],
  ['Investments', 9000, 15000, 18500, 22000, 22000],
  ['Car loan', 8000, 7000, 6000, 4000, 4000],
  ['Non property Net Worth', 4900, 12200, 17500, 24100, 24100],
  ['% Increase', null, 1.49, 0.43, 0.38, null],
  ['Retirement goal', 2000000, 2000000, 2000000, 2000000, 2000000],
  ['Salary', null, '60k', '62k', '65k', null],
  ['Notes', null, null, 'Paid off card', 'New job', null],
];

const tx = [
  ['2026-11-03', 'GROCERY MART #88 SPRINGFIELD', 'Debit', 54.2, 'Groceries'],
  ['2026-11-05', 'ACME CORP PAYROLL', 'Credit', 2400, 'Sam Payroll'],
  ['2026-11-09', 'FUEL STOP 221', 'Debit', 38.1, 'Gas'],
  ['2026-11-12', 'PRAIRIE APARTMENTS RENT', 'Debit', 1100, 'Rent'],
  ['2026-11-15', 'CITY UTILITIES', 'Debit', 142.75, 'Utilities'],
  ['2026-11-19', 'ACME CORP PAYROLL', 'Credit', 2400, 'Sam Payroll'],
  ['2026-11-22', 'TACO PALACE', 'Debit', 23.4, 'Restaurants'],
  ['2026-11-26', 'TRANSFER TO ROTH IRA', 'Debit', 300, 'Investment'],
];
const transactions = [
  ['Account Name', 'Processed Date', 'Description', 'Credit or Debit', 'Amount', 'Category'],
  ...tx.map(([d, desc, type, amt, cat]) => ['PRAIRIE CHECKING', D(d), desc, type, amt, cat]),
];

const budget = [
  ['Label', null], ['Sam income', 4800], ['Misc income', 100], ['Total income', 4900],
  ['Rent', 1100], ['Utilities', 150], ['Total home cost', 1250],
  ['Health insurance', 90], ['Total insurance', 90],
  ['Roth IRA', 300], ['Total investments', 300],
  ['Groceries', 400], ['Gas', 120], ['Restaurants', 80], ['Total everyday', 600],
  ['Netflix', 15.49], ['Subscription total', 15.49],
  ['total left over', 2644.51],
];

const cells = (rows) => rows.map((r) => r.map((v) => (v === null ? null : typeof v === 'object' ? { ...v, type: Date } : { value: v })));
const out = path.join(root, 'e2e', 'fixtures', 'sibling-tracker.xlsx');
await writeExcelFile([
  { sheet: 'General tracking', data: cells(general) },
  { sheet: 'Transaction tracking', data: cells(transactions) },
  { sheet: 'Budget 2026', data: cells(budget) },
]).toFile(out);
console.log('wrote', out);
