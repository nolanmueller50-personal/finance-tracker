import { describe, expect, it } from 'vitest';
import { parseAmount } from './money.js';
import { parseDate, detectDateFormat, addMonths } from './dates.js';
import { merchantKey } from './merchant.js';
import { matchRule, learnRules } from './rules.js';
import { fingerprints } from './fingerprint.js';
import { parseCsvText } from './importers/readFile.js';
import { findHeaderRow, guessMapping, guessFlip } from './importers/detect.js';
import { applyMapping } from './importers/normalize.js';
import { parseOfx } from './importers/ofx.js';
import { averageSummary, DEFAULT_CATEGORIES, findCategory, guessKind, monthlySummary, netWorth, yearStartBaseline } from './finance.js';
import { starterMatch } from './starterRules.js';

describe('parseAmount', () => {
  it.each([
    ['15.26', 15.26], ['$1,912.51', 1912.51], ['-13.90', -13.9], ['(49.96)', -49.96],
    ['12.34-', -12.34], ['12.00 DR', -12], ['12.00 CR', 12], ['1.234,56', 1234.56],
    ['', null], ['abc', null], [42.1, 42.1], [null, null], ['+5', 5],
  ])('%s -> %s', (input, expected) => expect(parseAmount(input)).toBe(expected));
});

describe('parseDate', () => {
  it('reads common formats', () => {
    expect(parseDate('2026-12-03')).toBe('2026-12-03');
    expect(parseDate('12/03/2026')).toBe('2026-12-03');
    expect(parseDate('03/12/2026', 'dmy')).toBe('2026-12-03');
    expect(parseDate('12/3/26')).toBe('2026-12-03');
    expect(parseDate('20261203120000[-5:EST]')).toBe('2026-12-03');
    expect(parseDate('Dec 3, 2026')).toBe('2026-12-03');
    expect(parseDate('03-Dec-2026')).toBe('2026-12-03');
    expect(parseDate(new Date(Date.UTC(2026, 11, 3)))).toBe('2026-12-03');
    expect(parseDate(46359)).toBe('2026-12-03'); // Excel serial
  });
  it('rejects junk', () => {
    expect(parseDate('Total')).toBeNull();
    expect(parseDate('02/30/2026')).toBeNull();
    expect(parseDate('')).toBeNull();
  });
  it('detects day-first files', () => {
    expect(detectDateFormat(['01/02/2026', '25/02/2026'])).toBe('dmy');
    expect(detectDateFormat(['01/02/2026', '02/25/2026'])).toBe('mdy');
  });
  it('adds months across years', () => {
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });
});

describe('merchantKey', () => {
  it.each([
    ['WITHDRAWAL DEBIT CARD VISA DEBIT SAMS CLUB #6568 SPRINGFIELD IL', 'SAMS CLUB'],
    ['RECURRING WITHDRAWAL DEBIT CARD VISA DEBIT SPOTIFY USA 877-7781161 NY', 'SPOTIFY USA'],
    ['DEPOSIT ACH ACME WIDGETS LLC TYPE: PAYROLL ID: 9138864008 CO: ACME WIDGETS LLC ENTRY CLASS CODE: PPD', 'ACME WIDGETS LLC'],
    ['WITHDRAWAL ACH OAKWOOD APTS-7 TYPE: WEB PMTS ID: 9000615921 CO: OAKWOOD APTS-7', 'OAKWOOD'],
    ['WITHDRAWAL ACH TOWNHOMES-7 TYPE: WEB PMTS ID: 9000615921', 'TOWNHOMES-7'],
    ['WITHDRAWAL DEBIT CARD VISA DEBIT AMAZON MKTPL*C47A86VX3 AMZN.COM/BILL WA', 'AMAZON MKTPL'],
    ["WITHDRAWAL POS #812244 KOHL'S #1499 100 MAIN ST SPRINGFIELD IL", "KOHL'S"],
    ['WITHDRAWAL POS #182309 MEGA SAVER (500 ELM ST) SPRINGFIELD IL', 'MEGA SAVER'],
    ['WITHDRAWAL ADJUSTMENT DEBIT CARD CREDIT VOUCHER AMAZON MKTPLACE PMTS AMZN.COM/BILL WA', 'AMAZON MKTPLACE PMTS AMZN.COM/BILL'],
    ['WITHDRAWAL DEBIT CARD VISA DEBIT SQ *THE COFFEE SHOP GOSQ.COM IA', 'THE COFFEE SHOP GOSQ.COM'],
    ['CHECK #1234', ''],
  ])('%s', (desc, key) => expect(merchantKey(desc)).toBe(key));
});

describe('rules', () => {
  const rules = [
    { pattern: 'AMAZON MKTPL', payee: 'Amazon', category_id: 'misc' },
    { pattern: 'AMAZON MKTPLACE PMTS AMZN.COM/BILL', payee: 'Amazon return', category_id: 'income' },
  ];
  it('matches the most specific rule', () => {
    expect(matchRule('WITHDRAWAL DEBIT CARD VISA DEBIT AMAZON MKTPL*XYZ123 AMZN.COM/BILL WA', rules).payee).toBe('Amazon');
    expect(matchRule('WITHDRAWAL ADJUSTMENT DEBIT CARD CREDIT VOUCHER AMAZON MKTPLACE PMTS AMZN.COM/BILL WA', rules).payee).toBe('Amazon return');
    expect(matchRule('SOMETHING ELSE', rules)).toBeNull();
  });
  it('learns the most common category and label per merchant', () => {
    const learned = learnRules([
      { description: 'POS #1 WM SUPERCENTER #4256 SPRINGFIELD IL', payee: 'Walmart', category_id: 'groc' },
      { description: 'POS #2 WM SUPERCENTER #4256 SPRINGFIELD IL', payee: 'walmart', category_id: 'groc' },
      { description: 'POS #3 WM SUPERCENTER #4256 SPRINGFIELD IL', payee: 'Walmart', category_id: 'house' },
      { description: 'CHECK #55', payee: 'Check', category_id: 'rent' },
    ]);
    expect(learned).toEqual([{ pattern: 'WM SUPERCENTER', payee: 'Walmart', category_id: 'groc' }]);
  });
});

describe('fingerprints', () => {
  it('keeps identical rows apart and is stable across files', () => {
    const a = { date: '2026-12-02', amount: -13.9, description: 'SPOTIFY' };
    const b = { date: '2026-12-01', amount: -5, description: 'OTHER' };
    const first = fingerprints([a, a, b]);
    expect(new Set(first).size).toBe(3);
    const second = fingerprints([b, a, a]);
    expect(new Set(second)).toEqual(new Set(first));
  });
});

// Same layout as the bank's export, made-up rows.
const BANK_CSV = `"Account Name","Processed Date","Description","Check Number","Credit or Debit","Amount"
"PREMIER CHECKING",2026-12-03,"WITHDRAWAL DEBIT CARD VISA DEBIT SAMS CLUB #6568 SPRINGFIELD IL",,"Debit",15.26
"PREMIER CHECKING",2026-12-02,"DEPOSIT ACH ACME WIDGETS LLC TYPE: PAYROLL ID: 1 CO: ACME WIDGETS LLC ENTRY CLASS CODE: PPD",,"Credit",1912.51
"PREMIER CHECKING",2026-12-01,"CHECK",1042,"Debit",200.00
`;

describe('importing the bank CSV layout', () => {
  const rows = parseCsvText(BANK_CSV);
  const headerAt = findHeaderRow(rows);
  const mapping = guessMapping(rows[headerAt], rows.slice(headerAt + 1));

  it('finds the columns', () => {
    expect(headerAt).toBe(0);
    expect(mapping).toMatchObject({ date: 1, description: 2, checkNumber: 3, type: 4, amount: 5, amountMode: 'type', dateFormat: 'ymd' });
  });
  it('signs debits negative and credits positive', () => {
    const { rows: out, errors } = applyMapping(rows.slice(1), mapping);
    expect(errors).toEqual([]);
    expect(out.map((r) => r.amount)).toEqual([-15.26, 1912.51, -200]);
    expect(out[2].checkNumber).toBe('1042');
    expect(out[0].date).toBe('2026-12-03');
  });
});

describe('other bank layouts', () => {
  it('handles separate debit/credit columns with info lines on top', () => {
    const csv = `Account: ****1234
Statement period,01/11/2026 - 30/11/2026

Date,Details,Debit,Credit,Balance
25/11/2026,COFFEE HOUSE,4.50,,100.00
26/11/2026,SALARY,,2000.00,2100.00
Total,,4.50,2000.00,
`;
    const rows = parseCsvText(csv);
    const h = findHeaderRow(rows);
    const m = guessMapping(rows[h], rows.slice(h + 1));
    expect(m).toMatchObject({ amountMode: 'split', dateFormat: 'dmy' });
    const { rows: out, errors } = applyMapping(rows.slice(h + 1), m, h + 2);
    expect(out.map((r) => [r.date, r.amount, r.description])).toEqual([
      ['2026-11-25', -4.5, 'COFFEE HOUSE'],
      ['2026-11-26', 2000, 'SALARY'],
    ]);
    expect(errors).toHaveLength(1); // the "Total" line
  });
  it('handles a signed amount column and credit-card sign flipping', () => {
    const csv = `Transaction Date,Post Date,Description,Category,Type,Amount
12/01/2026,12/02/2026,NETFLIX.COM,Entertainment,Sale,15.49
12/03/2026,12/03/2026,PAYMENT THANK YOU,,Payment,-500.00
`;
    const rows = parseCsvText(csv);
    const m = guessMapping(rows[0], rows.slice(1));
    expect(m).toMatchObject({ date: 0, description: 2, category: 3, amount: 5, amountMode: 'signed' });
    m.flipSign = guessFlip(m, rows.slice(1), 'credit_card');
    // Only half the sample is positive, so no automatic flip; the user can tick it.
    expect(m.flipSign).toBe(false);
    m.flipSign = true;
    const { rows: out } = applyMapping(rows.slice(1), m);
    expect(out.map((r) => r.amount)).toEqual([-15.49, 500]);
    expect(out[0].categoryName).toBe('Entertainment');
  });
  it('reads OFX', () => {
    const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>987654321</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203120000[-6:CST]<TRNAMT>-15.26<FITID>1<NAME>SAMS CLUB #6568<MEMO>SPRINGFIELD IL
<STMTTRN><TRNTYPE>CHECK<DTPOSTED>20261201<TRNAMT>-200.00<FITID>2<CHECKNUM>1042<NAME>CHECK 1042
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const { transactions, accountHint } = parseOfx(ofx);
    expect(accountHint).toBe('4321');
    expect(transactions).toEqual([
      { date: '2026-12-03', amount: -15.26, description: 'SAMS CLUB #6568 SPRINGFIELD IL', checkNumber: '' },
      { date: '2026-12-01', amount: -200, description: 'CHECK 1042', checkNumber: '1042' },
    ]);
  });
});

describe('new-user helpers', () => {
  const cats = DEFAULT_CATEGORIES.map((c, i) => ({ ...c, id: `c${i}` }));
  const name = (c) => c?.name ?? null;
  it('maps bank category names onto existing categories', () => {
    expect(name(findCategory('Grocery', cats))).toBe('Groceries');
    expect(name(findCategory('Dining', cats))).toBe('Restaurants');
    expect(name(findCategory('Gas/Automotive', cats))).toBe('Gas');
    expect(name(findCategory('Payment/Credit', cats))).toBe('Transfer');
    expect(name(findCategory('Restaurants & Bars', cats))).toBe('Restaurants');
    expect(name(findCategory('groceries', cats))).toBe('Groceries');
    expect(findCategory('Other Travel', cats)).toBeNull();
  });
  it('treats card payments as not counted', () => {
    expect(guessKind('Credit Card Payment')).toBe('ignore');
    expect(guessKind('Payment/Credit')).toBe('ignore');
    expect(guessKind('Paychecks')).toBe('income');
  });
  it('built-in rules categorize common merchants and card payments', () => {
    const pick = (d) => { const m = starterMatch(d, cats); return m && [name(cats.find((c) => c.id === m.category_id)), m.payee]; };
    expect(pick('KROGER #0412 COLUMBUS OH')).toEqual(['Groceries', 'Kroger']);
    expect(pick('Payment to Chase card ending in 4421 12/10')).toEqual(['Transfer', 'Credit card payment']);
    expect(pick('SHELL OIL 57444 COLUMBUS OH')).toEqual(['Gas', 'Shell Oil']);
    expect(pick('ACME CORP PAYROLL PPD ID: 9911223344')).toEqual(['Paycheck', 'Paycheck']);
    expect(pick('NETFLIX.COM 866-579-7172 CA')).toEqual(['Entertainment', 'Netflix']);
    expect(pick('WM SUPERCENTER #4256')).toEqual(['Groceries', 'Walmart']);
    expect(pick('SOME LOCAL SHOP')).toBeNull();
  });
});

describe('totals match the Excel sheet', () => {
  const cats = new Map([
    ['pay', { id: 'pay', kind: 'income' }],
    ['groc', { id: 'groc', kind: 'expense' }],
    ['inv', { id: 'inv', kind: 'savings' }],
    ['redsav', { id: 'redsav', kind: 'savings' }],
    ['xfer', { id: 'xfer', kind: 'ignore' }],
  ]);
  it('income, expense, investment and net', () => {
    const m = monthlySummary([
      { date: '2026-11-02', amount: 2000, category_id: 'pay' },
      { date: '2026-11-03', amount: -300, category_id: 'groc' },
      { date: '2026-11-04', amount: 20, category_id: 'groc' }, // refund lowers spending
      { date: '2026-11-05', amount: -583, category_id: 'inv' },
      { date: '2026-11-06', amount: 100, category_id: 'redsav' }, // taken back out of savings
      { date: '2026-11-07', amount: -1000, category_id: 'xfer' },
      { date: '2026-11-08', amount: -12, category_id: null },
    ], cats).get('2026-11');
    expect(m).toMatchObject({ income: 2000, expense: 280, savings: 483, net: 1720, afterSavings: 1237, uncategorizedCount: 1 });
  });
  it('averages several months, counting empty months as zero', () => {
    const s = monthlySummary([
      { date: '2026-09-02', amount: 3000, category_id: 'pay' },
      { date: '2026-09-03', amount: -600, category_id: 'groc' },
      { date: '2026-10-02', amount: 3000, category_id: 'pay' },
      { date: '2026-10-03', amount: -300, category_id: 'groc' },
      { date: '2026-10-04', amount: -900, category_id: 'inv' },
    ], cats);
    const avg = averageSummary(s, ['2026-08', '2026-09', '2026-10']);
    expect(avg).toMatchObject({ income: 2000, expense: 300, savings: 300, net: 1700, afterSavings: 1400, count: 3 });
    expect(avg.byCategory.get('groc')).toBe(300);
  });
  it('net worth groups', () => {
    const accounts = [
      { id: 'c', type: 'checking' }, { id: 's', type: 'savings' }, { id: 'r', type: 'retirement' },
      { id: 'h', type: 'property' }, { id: 'l', type: 'loan' }, { id: 'm', type: 'mortgage' },
    ];
    const nw = netWorth(new Map([['c', 100], ['s', 50], ['r', 1000], ['h', 5000], ['l', 30], ['m', 4000]]), accounts);
    expect(nw).toMatchObject({ cash: 150, investments: 1000, nonProperty: 1120, total: 2120 });
  });
  it('year-start baseline', () => {
    const snaps = [{ date: '2025-01-01' }, { date: '2026-01-01' }, { date: '2026-08-13' }, { date: '2026-11-02' }];
    expect(yearStartBaseline(snaps[3], snaps).date).toBe('2026-01-01');
    expect(yearStartBaseline(snaps[1], snaps).date).toBe('2025-01-01');
    expect(yearStartBaseline(snaps[0], snaps)).toBeNull();
  });
});
