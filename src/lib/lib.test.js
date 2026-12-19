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
import { averageSummary, DEFAULT_CATEGORIES, findCategory, guessAccountType, guessKind, monthlySummary, netWorth, suggestBudget, yearStartBaseline } from './finance.js';
import { groupByStore } from './rules.js';
import { itemsToLines, parseStatementLines } from './importers/pdfText.js';
import { starterMatch } from './starterRules.js';
import { analyzeWorkbook, checkAgainstSheet, guessBudgetCategory, guessTrackerType } from './importers/tracker.js';
import { balanceForAccount, carriedBalances, endingBalanceFromRows, laterGaps, planBalanceUpdate } from './balances.js';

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

describe('PDF statements', () => {
  it('reads a checking statement with a running balance (signs from the balance)', () => {
    const lines = [
      'Springfield Credit Union',
      'Statement Period: 11/01/2026 through 11/30/2026',
      'Beginning Balance  $1,500.00',
      'Date  Description  Amount  Balance',
      '11/03  AEP OHIO UTILITY PAYMENT  101.33  1,398.67',
      '11/05  ACME CORP PAYROLL  2,450.00  3,848.67',
      '11/12  KROGER #0412 SPRINGFIELD IL  73.08  3,775.59',
      'Ending Balance  $3,775.59',
      'Page 1 of 2',
    ];
    const { rows, found } = parseStatementLines(lines, '2026-12-18');
    expect(found).toBe(3);
    expect(rows[0]).toEqual(['Date', 'Description', 'Amount']);
    expect(rows.slice(1)).toEqual([
      ['2026-11-03', 'AEP OHIO UTILITY PAYMENT', -101.33],
      ['2026-11-05', 'ACME CORP PAYROLL', 2450],
      ['2026-11-12', 'KROGER #0412 SPRINGFIELD IL', -73.08],
    ]);
  });

  it('uses section headings when there is no balance column, and spans a new year', () => {
    const lines = [
      'Statement closing date January 10, 2027',
      'Deposits and other credits',
      '12/29  Online transfer from savings  300.00',
      'Withdrawals and other debits',
      '12/30  SHELL OIL 57444  41.02',
      '01/04  NETFLIX.COM  15.49',
      'Total withdrawals  56.51',
    ];
    expect(parseStatementLines(lines, '2027-01-12').rows.slice(1)).toEqual([
      ['2026-12-29', 'Online transfer from savings', 300],
      ['2026-12-30', 'SHELL OIL 57444', -41.02],
      ['2027-01-04', 'NETFLIX.COM', -15.49],
    ]);
  });

  it('keeps written signs and handles card statements with two dates', () => {
    const lines = [
      'Opening/Closing Date 11/16/26 - 12/15/26',
      'Dec 01  Dec 02  PAYMENT THANK YOU  -500.00',
      'Nov 20  Nov 21  TARGET 00012345  54.21',
      '11/25  11/26  REFUND AMAZON  12.00 CR',
    ];
    expect(parseStatementLines(lines, '2026-12-18').rows.slice(1)).toEqual([
      ['2026-12-01', 'PAYMENT THANK YOU', -500],
      ['2026-11-20', 'TARGET 00012345', 54.21],
      ['2026-11-25', 'REFUND AMAZON', 12],
    ]);
  });

  it('joins positioned words into lines with column gaps', () => {
    const items = [
      { text: '11/03', x: 50, y: 700, w: 25, h: 10 },
      { text: 'AEP OHIO', x: 100, y: 700.5, w: 45, h: 10 },
      { text: 'UTILITY', x: 148, y: 700, w: 35, h: 10 },
      { text: '101.33', x: 400, y: 700, w: 30, h: 10 },
      { text: 'Header', x: 50, y: 750, w: 30, h: 10 },
    ];
    expect(itemsToLines(items)).toEqual(['Header', '11/03  AEP OHIO UTILITY  101.33']);
  });
});

describe('new-user helpers 2', () => {
  it('guesses account types from names', () => {
    expect(guessAccountType('Joint Checking (...2291)')).toBe('checking');
    expect(guessAccountType('Sapphire Card')).toBe('credit_card');
    expect(guessAccountType('High Yield Savings')).toBe('savings');
    expect(guessAccountType('Fidelity 401k')).toBe('retirement');
    expect(guessAccountType('Car Loan')).toBe('loan');
  });

  it('finds an Account column in multi-account exports', () => {
    const headers = ['Date', 'Merchant', 'Category', 'Account', 'Original Statement', 'Notes', 'Amount', 'Tags'];
    const sample = [['2026-12-14', 'Kroger', 'Groceries', 'Joint Checking', 'KROGER #0412', '', '-86.19', '']];
    const m = guessMapping(headers, sample);
    expect(m.account).toBe(3);
    expect(applyMapping(sample, m).rows[0].accountName).toBe('Joint Checking');
  });

  it('groups uncategorized transactions by store', () => {
    const groups = groupByStore([
      { id: 1, description: 'KROGER #0412 SPRINGFIELD IL', amount: -10, payee: '' },
      { id: 2, description: 'KROGER #0999 SPRINGFIELD IL', amount: -20, payee: '' },
      { id: 3, description: 'CHECK 1043', amount: -1200, payee: '' },
      { id: 4, description: 'CHECK 1044', amount: -1200, payee: '' },
      { id: 5, description: 'NETFLIX.COM 866-579-7172 CA', amount: -15.49, payee: 'Netflix' },
    ]);
    expect(groups.map((g) => [g.key, g.rows.length, g.rule])).toEqual([
      ['CHECK', 2, false], ['KROGER', 2, true], ['NETFLIX.COM', 1, true],
    ]);
    expect(groups[1].total).toBe(-30);
    expect(groups[2].label).toBe('Netflix');
  });

  it('suggests budget lines from average spending', () => {
    const cats = [
      { id: 'g', name: 'Groceries', kind: 'expense' },
      { id: 'r', name: 'Rent', kind: 'expense' },
      { id: 'p', name: 'Paycheck', kind: 'income' },
      { id: 't', name: 'Transfer', kind: 'ignore' },
    ];
    const byId = new Map(cats.map((c) => [c.id, c]));
    const tx = [
      { date: '2026-10-03', amount: -401, category_id: 'g' }, { date: '2026-11-03', amount: -500, category_id: 'g' },
      { date: '2026-10-01', amount: -1200, category_id: 'r' }, { date: '2026-11-01', amount: -1200, category_id: 'r' },
      { date: '2026-10-15', amount: 4900, category_id: 'p' }, { date: '2026-11-15', amount: 4904, category_id: 'p' },
      { date: '2026-11-20', amount: -300, category_id: 't' },
    ];
    const s = suggestBudget(monthlySummary(tx, byId), ['2026-11', '2026-10'], cats, [{ category_id: 'r', amount: 1200 }]);
    expect(s.map((x) => [x.category.name, x.amount])).toEqual([['Paycheck', 4900], ['Groceries', 460]]);
  });
});

describe('statement ending balances for net worth', () => {
  it('reads the ledger balance from OFX', () => {
    const ofx = `OFXHEADER:100
<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261210<TRNAMT>-54.21<FITID>1<NAME>TARGET
</BANKTRANLIST><LEDGERBAL><BALAMT>-523.10<DTASOF>20261214120000</LEDGERBAL><AVAILBAL><BALAMT>4476.90<DTASOF>20261214</AVAILBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
    expect(parseOfx(ofx).endingBalance).toEqual({ amount: -523.1, date: '2026-12-14' });
    expect(parseOfx('<OFX><STMTTRN><DTPOSTED>20261201<TRNAMT>-1.00<NAME>X</OFX>').endingBalance).toBeNull();
  });

  it('reads the ending balance line of a PDF, dated at the statement end', () => {
    const lines = [
      'Statement Period: 11/15/2026 through 12/14/2026',
      'Beginning Balance $1,250.00',
      '11/17  ACME CORP PAYROLL  2,450.00  3,700.00',
      '12/12  NETFLIX.COM  15.49  3,684.51',
      'Ending Balance $3,684.51',
    ];
    expect(parseStatementLines(lines, '2026-12-18').ending).toEqual({ amount: 3684.51, date: '2026-12-14' });
  });

  it('falls back to the running balance, or nothing, in a PDF', () => {
    const lines = ['Beginning Balance  500.00', '11/03  KROGER  20.00  480.00', '11/05  PAYROLL  100.00  580.00'];
    expect(parseStatementLines(lines, '2026-12-18').ending).toEqual({ amount: 580, date: '2026-11-05' });
    expect(parseStatementLines(['11/03  KROGER  20.00'], '2026-12-18').ending).toBeNull();
  });

  it('takes the newest running balance from a Balance column, either file order', () => {
    const csv = `Details,Posting Date,Description,Amount,Type,Balance
CREDIT,12/15/2026,PAYROLL,2450.00,ACH_CREDIT,4312.55
DEBIT,12/15/2026,KROGER,-86.19,DEBIT_CARD,1862.55
DEBIT,12/14/2026,SHELL,-41.02,DEBIT_CARD,1948.74
`;
    const rows = parseCsvText(csv);
    const m = guessMapping(rows[0], rows.slice(1));
    expect(m.balance).toBe(5);
    const { rows: out } = applyMapping(rows.slice(1), m);
    expect(endingBalanceFromRows(out)).toEqual({ amount: 4312.55, date: '2026-12-15' });
    expect(endingBalanceFromRows([...out].reverse())).toEqual({ amount: 4312.55, date: '2026-12-15' });
    expect(endingBalanceFromRows(out.map((r) => ({ ...r, balance: null })))).toBeNull();
  });

  it('stores debts as the amount owed', () => {
    expect(balanceForAccount(-523.1, 'credit_card')).toBe(523.1);
    expect(balanceForAccount(523.1, 'credit_card')).toBe(523.1);
    expect(balanceForAccount(-12.5, 'checking')).toBe(-12.5);
    expect(balanceForAccount(-180000, 'mortgage')).toBe(180000);
  });

  it('adds to a nearby update or starts one that carries the other accounts over', () => {
    const snaps = [
      { id: 'a', date: '2026-10-31', balances: new Map([['chk', 900], ['ira', 5000], ['hsa', 0]]) },
      { id: 'b', date: '2026-11-30', balances: new Map([['chk', 1000], ['ira', 5200], ['hsa', 300]]) },
    ];
    expect(planBalanceUpdate(snaps, '2026-12-04').target.id).toBe('b');
    expect(planBalanceUpdate(snaps, '2026-11-02').target.id).toBe('a');
    const plan = planBalanceUpdate(snaps, '2026-12-14');
    expect(plan).toEqual({ target: null, carryFrom: snaps[1] });
    const accounts = [{ id: 'chk' }, { id: 'ira' }, { id: 'hsa', archived: true }];
    expect(carriedBalances(plan.carryFrom, accounts, new Set(['chk']))).toEqual([{ account_id: 'ira', balance: 5200 }]);
    expect(planBalanceUpdate([], '2026-12-14')).toEqual({ target: null, carryFrom: null });
    expect(planBalanceUpdate(snaps, '2026-01-01').carryFrom).toBeNull();
  });

  it('carries a balance into newer updates that lack the account', () => {
    const snaps = [
      { id: 'a', date: '2026-10-31', balances: new Map([['ira', 1]]) },
      { id: 'b', date: '2026-11-30', balances: new Map([['ira', 1]]) },
      { id: 'c', date: '2026-12-31', balances: new Map([['ira', 1], ['chk', 5]]) },
      { id: 'd', date: '2027-01-31', balances: new Map([['ira', 1]]) },
    ];
    expect(laterGaps(snaps, '2026-10-31', 'chk').map((s) => s.id)).toEqual(['b']);
    expect(laterGaps(snaps, '2026-12-31', 'chk').map((s) => s.id)).toEqual(['d']);
    expect(laterGaps(snaps, '2026-10-31', 'ira')).toEqual([]);
  });
});

describe('spreadsheet tracker import', () => {
  const D = (iso) => new Date(`${iso}T00:00:00Z`);
  // A made-up tracker laid out like the original workbook: accounts down, dates across.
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
  const transactions = [
    ['Account Name', 'Processed Date', 'Description', 'Credit or Debit', 'Amount', 'Category'],
    ['PRAIRIE CHECKING', '2026-11-03', 'GROCERY MART', 'Debit', 54.2, 'Groceries'],
    ['PRAIRIE CHECKING', '2026-11-05', 'ACME PAYROLL', 'Credit', 2400, 'Sam Payroll'],
    ['PRAIRIE CHECKING', '2026-11-09', 'FUEL STOP', 'Debit', 38.1, 'Gas'],
  ];
  const budget = [
    ['Label'], ['Sam income', 4800], ['Misc income', 100], ['Total income', 4900],
    ['Rent', 1100], ['Utilities', 150], ['Total home cost', 1250],
    ['Health insurance', 90], ['Total insurance', 90],
    ['Roth IRA', 300], ['Total investments', 300],
    ['Netflix', 15.49], ['Subscription total', 15.49],
    ['total left over', 3244.51],
  ];
  const sheets = [
    { name: 'General tracking', rows: general },
    { name: 'Transaction tracking', rows: transactions },
    { name: 'Budget 2026', rows: budget },
  ];
  const found = analyzeWorkbook(sheets, '2026-12-18');

  it('finds the three parts', () => {
    expect(found.transactions).toMatchObject({ sheetName: 'Transaction tracking', count: 3 });
    expect(found.history.sheetName).toBe('General tracking');
    expect(found.history.dates).toEqual(['2025-01-01', '2025-07-01', '2026-01-01', '2026-11-30']); // future column dropped
    expect(found.history.goal).toBe(2000000);
  });

  it('keeps accounts and leaves out totals and worked-out rows', () => {
    const kinds = Object.fromEntries(found.history.rows.map((r) => [r.label, r.kind]));
    expect(kinds).toMatchObject({
      Checking: 'account', Savings: 'account', 'Total "cash"': 'total', '401k': 'account', 'Roth IRA': 'account', Others: 'account',
      Investments: 'total', 'Car loan': 'account', 'Non property Net Worth': 'calculated', '% Increase': 'calculated',
      'Retirement goal': 'goal', Salary: 'text', Notes: 'text',
    });
    const types = Object.fromEntries(found.history.rows.filter((r) => r.kind === 'account').map((r) => [r.label, r.type]));
    expect(types).toEqual({ Checking: 'checking', Savings: 'savings', '401k': 'retirement', 'Roth IRA': 'retirement', Others: 'investment', 'Car loan': 'loan' });
    expect(found.history.rows.find((r) => r.label === 'Salary').field).toBe('income_note');
  });

  it('keeps the part of a total that its rows do not explain', () => {
    expect(found.history.earlier.map((e) => [e.name, e.values, e.archived])).toEqual([
      ['Cash (not split out)', [3900, null, null, null], true],
      ['Investments (not split out)', [9000, null, 500, null], true],
    ]);
  });

  it('adds up to the net worth written in the sheet', () => {
    const accts = [...found.history.rows, ...found.history.earlier].filter((r) => r.kind === 'account').map((r, i) => ({ ...r, id: String(i) }));
    const nwOf = (j) => netWorth(new Map(accts.filter((a) => a.values[j] !== null).map((a) => [a.id, a.values[j]])), accts);
    expect(checkAgainstSheet(found.history, accts, nwOf)).toEqual([{ label: 'Non property Net Worth', matched: 4, checked: 4, mismatches: [] }]);
  });

  it('reads budget groups from the Total rows', () => {
    expect(found.budget.lines.map((l) => [l.group, l.name, l.amount])).toEqual([
      ['Income', 'Sam income', 4800], ['Income', 'Misc income', 100],
      ['Home', 'Rent', 1100], ['Home', 'Utilities', 150],
      ['Insurance', 'Health insurance', 90], ['Investments', 'Roth IRA', 300], ['Subscription', 'Netflix', 15.49],
    ]);
  });

  it('reads a tracker with dates down the side and headings in the budget', () => {
    const grid = [
      ['Month', 'Chase Checking', 'Vanguard', 'Mortgage', 'Net worth'],
      ['Jan 31, 2026', 1000, 20000, 150000, -129000],
      ['Feb 28, 2026', 1100, 20500, 149500, -127900],
    ];
    const plan = [['Bills'], ['Rent', 900], ['Phone', 60], ['Fun'], ['Dining out', 120], ['Movies', 30]];
    const f = analyzeWorkbook([{ name: 'Balances', rows: grid }, { name: 'Plan', rows: plan }], '2026-12-18');
    expect(f.history.dates).toEqual(['2026-01-31', '2026-02-28']);
    expect(f.history.rows.map((r) => [r.label, r.kind, r.type])).toEqual([
      ['Chase Checking', 'account', 'checking'], ['Vanguard', 'account', 'investment'],
      ['Mortgage', 'account', 'mortgage'], ['Net worth', 'calculated', undefined],
    ]);
    expect(f.budget.lines.map((l) => `${l.group}/${l.name}`)).toEqual(['Bills/Rent', 'Bills/Phone', 'Fun/Dining out', 'Fun/Movies']);
  });

  it('guesses account types and budget categories', () => {
    expect(guessTrackerType('Total Debt (non property)')).toBe('other_debt');
    expect(guessTrackerType('Property: Home+Land')).toBe('property');
    expect(guessTrackerType('House Mortgage')).toBe('mortgage');
    const cats = [...DEFAULT_CATEGORIES, { name: 'Sam Payroll', kind: 'income' }].map((c, i) => ({ ...c, id: String(i) }));
    const cat = (name, group = '') => guessBudgetCategory(name, group, cats)?.name ?? null;
    expect(cat('Sam income', 'Income')).toBe('Sam Payroll');
    expect(cat('Misc income', 'Income')).toBe('MISC Income');
    expect(cat('Health insurance')).toBe('Insurance');
    expect(cat('Roth IRA')).toBe('Investment');
    expect(cat('Spotify')).toBe('Entertainment');
    expect(cat('Church Donation')).toBe('Donation');
    expect(cat('Something odd')).toBeNull();
  });
});
