// Reading a home-made spreadsheet tracker (Excel workbook) into the app:
//  - a balance history grid: one row per account and one column per date (or the
//    other way round), with total / net-worth / percentage rows mixed in
//  - a transactions sheet (handled by the normal statement importer)
//  - a budget list: line items with amounts, grouped by heading or "Total ..." rows
// Nothing here assumes particular labels: totals are found by checking which rows
// add up the rows above them, and the import screen lets the user correct every guess.

import { parseDate } from '../dates.js';
import { parseAmount, round2 } from '../money.js';
import { findHeaderRow, guessMapping } from './detect.js';
import { applyMapping } from './normalize.js';
import { ACCOUNT_TYPES, findCategory, guessAccountType } from '../finance.js';

const str = (v) => (v === null || v === undefined || v instanceof Date ? '' : String(v).trim());
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /\d/.test(v) && !/%/.test(v) ? parseAmount(v) : null);
/** A date heading: a real date cell or date text (never a plain number, which may be a balance). */
const headingDate = (v) => (v instanceof Date || (typeof v === 'string' && /[a-z/-]/i.test(v)) ? parseDate(v) : null);

const transpose = (rows) => {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return Array.from({ length: width }, (_, c) => rows.map((r) => r[c] ?? null));
};

// Rows that are worked out from others, never an account of their own.
const CALCULATED = /net ?worth|increase|decrease|change|growth|predict|projection|forecast|average|difference|percent|%|ratio|to retirement/i;
const TOTAL_WORD = /\btotal|\bsum\b|subtotal/i;
const GOAL = /goal|target/i;

/** Where to put a text row of the history sheet. */
function textField(label) {
  if (/salary|income|pay\b|wage/i.test(label)) return 'income_note';
  if (/goal|plan|resolution/i.test(label)) return 'goals';
  if (/note|comment|memo|event|what happened/i.test(label)) return 'notes';
  return null;
}

/** Account type for a balance row, using the total it falls under as a hint ("Others" under "Investments"). */
export function guessTrackerType(label, parentLabel = '') {
  const n = label.toLowerCase();
  if (/mortgage/.test(n)) return 'mortgage';
  if (/credit|card|visa|mastercard|amex/.test(n)) return 'credit_card';
  if (/loan|auto|student/.test(n)) return 'loan';
  if (/debt|owe/.test(n)) return 'other_debt';
  if (/property|home|house|land|real estate|condo/.test(n)) return 'property';
  const guess = guessAccountType(label);
  if (guess !== 'checking' || /check|cash|bank|spending|joint/.test(n)) return guess;
  const p = parentLabel.toLowerCase();
  if (/invest|retire|brokerage|stock/.test(p)) return 'investment';
  if (/saving/.test(p)) return 'savings';
  if (/debt/.test(p)) return 'other_debt';
  if (/mortgage/.test(p)) return 'mortgage';
  if (/property|home|house|land|real estate/.test(p)) return 'property';
  return guess;
}

/** "Total \"cash\"" -> "Cash", "Total home cost" -> "Home". */
const cleanTotalLabel = (label) => {
  const s = label.replace(/["“”']/g, '').replace(/\b(total|subtotal|sum|costs?|amount)\b/gi, '').replace(/\s+/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : label;
};

/**
 * Find a balance history grid in one sheet (already oriented so dates run across).
 * Returns null, or { dates, dateCols, labelCol, rows: [{ label, values: [number|null], texts: [string] }] }.
 */
function readGrid(rows) {
  let best = null;
  for (let h = 0; h < Math.min(rows.length, 12); h++) {
    const dateCols = [];
    rows[h].forEach((v, c) => { const d = headingDate(v); if (d) dateCols.push({ c, d }); });
    if (!dateCols.length) continue;
    // Dates must be distinct (a transaction list repeats them).
    if (new Set(dateCols.map((x) => x.d)).size < dateCols.length * 0.9) continue;
    const first = dateCols[0].c;
    // The label column: the column left of the dates with the most text.
    let labelCol = -1;
    let labelScore = 0;
    for (let c = 0; c < first; c++) {
      const score = rows.slice(h + 1).filter((r) => str(r[c]) && num(r[c]) === null).length;
      if (score > labelScore) { labelCol = c; labelScore = score; }
    }
    if (labelCol < 0) continue;
    const body = rows.slice(h + 1).map((r) => ({
      label: str(r[labelCol]).replace(/\s+/g, ' '),
      values: dateCols.map(({ c }) => num(r[c])),
      texts: dateCols.map(({ c }) => (typeof r[c] === 'string' || num(r[c]) === null ? str(r[c]) : '')),
    })).filter((r) => r.label && (r.values.some((v) => v !== null) || r.texts.some(Boolean)));
    const numeric = body.filter((r) => r.values.some((v) => v !== null)).length;
    if (numeric >= 2 && (!best || numeric * dateCols.length > best.score)) {
      best = { score: numeric * dateCols.length, dates: dateCols.map((x) => x.d), rows: body };
    }
  }
  return best;
}

/**
 * Is `row` the sum of `children`? True when it matches on most dates where both have
 * numbers (sheets often counted something extra in older columns; that part is kept
 * separately, see classifyHistory).
 */
function isSumOf(row, children) {
  if (!children.length) return false;
  let checked = 0;
  let matched = 0;
  for (let j = 0; j < row.values.length; j++) {
    const v = row.values[j];
    const parts = children.map((c) => c.values[j]).filter((x) => x !== null);
    if (v === null || !parts.length) continue;
    if (v === 0 && parts.every((x) => x === 0)) continue; // all zero proves nothing
    checked++;
    if (Math.abs(parts.reduce((s, x) => s + x, 0) - v) <= Math.max(0.01, Math.abs(v) * 0.0005)) matched++;
  }
  return matched > 0 && matched >= checked * 0.6;
}

/**
 * Classify the rows of a balance grid. Returns rows with:
 *   kind: 'account' | 'total' | 'calculated' | 'goal' | 'text' | 'other'
 *   include (default choice), type (account type), field (for text rows), reason (why not included),
 *   parent (label of the total it sits under).
 * Plus `earlier`: accounts holding the part of a total that the rows above it don't
 * explain (older columns that only kept the total, or extra money counted in it).
 */
export function classifyHistory(grid) {
  const out = [];
  let group = []; // account rows since the last total
  for (const r of grid.rows) {
    const hasNumbers = r.values.some((v) => v !== null);
    const field = textField(r.label);
    if (!hasNumbers || (field && r.texts.some(Boolean))) {
      out.push({ ...r, kind: 'text', field, include: Boolean(field), reason: field ? '' : 'text' });
      continue;
    }
    if (GOAL.test(r.label)) { out.push({ ...r, kind: 'goal', include: false, reason: 'goal' }); continue; }
    if (CALCULATED.test(r.label)) { out.push({ ...r, kind: 'calculated', include: false, reason: 'calculated' }); group = []; continue; }
    // A total of the account rows above it (two or more, or one labelled "total").
    // Percentages: small fractions only (a row of zeros is still an account).
    const small = r.values.some((v) => v !== null && v !== 0 && Math.abs(v) <= 1.5) && r.values.every((v) => v === null || Math.abs(v) <= 1.5);
    if (small) { out.push({ ...r, kind: 'calculated', include: false, reason: 'calculated' }); continue; }
    const sum = isSumOf(r, group) && (group.length >= 2 || TOTAL_WORD.test(r.label));
    if (sum) {
      const children = group;
      out.push({ ...r, kind: 'total', include: false, reason: 'total', children: children.map((c) => c.label) });
      for (const c of children) {
        c.parent = r.label;
        c.type = guessTrackerType(c.label, r.label);
      }
      group = [];
      continue;
    }
    const row = { ...r, kind: 'account', include: true, type: guessTrackerType(r.label), name: TOTAL_WORD.test(r.label) ? cleanTotalLabel(r.label) : r.label };
    out.push(row);
    group.push(row);
  }

  // Where a total holds more than the rows above it (older columns that only kept the
  // total, or something counted in the total but not listed), keep the difference as its
  // own account, so net worth on those dates still matches the sheet.
  const earlier = [];
  for (const t of out.filter((r) => r.kind === 'total')) {
    const kids = out.filter((r) => r.kind === 'account' && r.parent === t.label);
    const values = t.values.map((v, j) => {
      if (v === null) return null;
      const rest = round2(v - kids.reduce((sum, k) => sum + (k.values[j] ?? 0), 0));
      return Math.abs(rest) >= 0.5 ? rest : null;
    });
    if (!values.some((v) => v !== null)) continue;
    const types = kids.map((k) => k.type);
    const type = types.sort((a, b) => types.filter((x) => x === b).length - types.filter((x) => x === a).length)[0] || guessTrackerType(t.label);
    const name = `${cleanTotalLabel(t.label)} (not split out)`;
    earlier.push({ label: name, name, values, texts: values.map(() => ''), kind: 'account', include: true, type, archived: values.at(-1) === null, fromTotal: t.label });
  }
  return { rows: out, earlier };
}

/**
 * Find the budget list in a sheet: [label, amount] rows, grouped by heading rows
 * (text only) or by the "Total ..." row that follows each group.
 * Returns null or { lines: [{ name, amount, group }] }.
 */
export function readBudget(rows) {
  const filled = rows.filter((r) => r.some((c) => str(c) || num(c) !== null));
  if (filled.length < 3) return null;
  const width = Math.max(...filled.map((r) => r.length));
  let labelCol = -1;
  let best = 0;
  for (let c = 0; c < width; c++) {
    const n = filled.filter((r) => str(r[c]) && num(r[c]) === null).length;
    if (n > best) { best = n; labelCol = c; }
  }
  if (labelCol < 0) return null;
  // The amount column: a header like "Budget"/"Amount"/"Monthly", else the first mostly-numeric column to the right.
  let amountCol = -1;
  for (let c = labelCol + 1; c < width && amountCol < 0; c++) {
    if (filled.slice(0, 3).some((r) => /budget|amount|monthly|planned|plan\b/i.test(str(r[c])))) amountCol = c;
  }
  for (let c = labelCol + 1; c < width && amountCol < 0; c++) {
    if (filled.filter((r) => num(r[c]) !== null).length >= filled.length * 0.5) amountCol = c;
  }
  if (amountCol < 0) return null;
  // An optional "Category" column (this app's own export has one).
  let categoryCol = -1;
  for (let c = 0; c < width && categoryCol < 0; c++) {
    if (c !== labelCol && c !== amountCol && filled.slice(0, 3).some((r) => /^category$/i.test(str(r[c])))) categoryCol = c;
  }

  const lines = [];
  let heading = '';
  let pending = [];
  for (const r of filled) {
    const label = str(r[labelCol]).replace(/\s+/g, ' ');
    const amount = num(r[amountCol]);
    if (!label) continue;
    if (amount === null) {
      // A heading (or the column names at the top).
      if (!/^(label|name|item|category|description|budget|amount)s?$/i.test(label)) {
        for (const p of pending) lines.push({ ...p, group: heading || 'Budget' });
        pending = [];
        heading = label;
      }
      continue;
    }
    if (TOTAL_WORD.test(label) || /left ?over|remaining|surplus|shortfall|difference|net\b/i.test(label)) {
      if (TOTAL_WORD.test(label) && pending.length) {
        const group = heading || cleanTotalLabel(label);
        for (const p of pending) lines.push({ ...p, group });
        pending = [];
      }
      continue;
    }
    pending.push({ name: label, amount: round2(Math.abs(amount)), ...(categoryCol >= 0 && str(r[categoryCol]) ? { category: str(r[categoryCol]) } : {}) });
  }
  for (const p of pending) lines.push({ ...p, group: heading || 'Budget' });
  return lines.length >= 2 ? { lines } : null;
}

// Budget line words -> a standard category (checked in order: "Health insurance" is Insurance).
const BUDGET_WORDS = [
  [/insurance/, 'Insurance'], [/phone|cell|mobile/, 'Phone'], [/roth|ira\b|401|hsa|invest|brokerage|saving/, 'Investment'],
  [/rent|mortgage/, 'Rent'], [/utilit|electric|water|internet|trash|sewer/, 'Utilities'], [/grocer/, 'Groceries'],
  [/restaurant|eating out|dining|take ?out/, 'Restaurants'], [/^gas|fuel/, 'Gas'], [/car|auto|vehicle/, 'Auto'],
  [/hulu|spotify|netflix|disney|subscription|prime|icloud|streaming|youtube/, 'Entertainment'],
  [/cloth|shoes/, 'Clothing'], [/household|home goods/, 'Household'], [/toiletr|personal|hair|women|makeup/, 'Personal Care'],
  [/contact|doctor|dental|medical|health|pharma|glasses/, 'Health'], [/church|donat|tithe|charity|giving/, 'Donation'],
];

/** The user's category a budget line most likely tracks, or null. */
export function guessBudgetCategory(name, group, categories) {
  const direct = findCategory(name, categories);
  if (direct) return direct;
  const n = name.toLowerCase();
  const byName = (target) => categories.find((c) => c.name.toLowerCase() === target.toLowerCase()) || null;
  if (/income|salary|pay(check|roll)?\b|wages/.test(n) || /income/i.test(group)) {
    const incomes = categories.filter((c) => c.kind === 'income');
    if (/misc|other|side/.test(n)) return incomes.find((c) => /misc|other/i.test(c.name)) || null;
    // "Sam income" -> a category named after the same person, e.g. "Sam Payroll".
    const first = n.split(/\s+/)[0];
    return incomes.find((c) => c.name.toLowerCase().split(/\s+/).includes(first)) || byName('Paycheck') || null;
  }
  for (const [re, target] of BUDGET_WORDS) if (re.test(n)) return byName(target);
  return null;
}

/** The sheet holding transactions, if any: { sheetIndex, count }. */
function findTransactions(sheets) {
  let best = null;
  sheets.forEach((s, i) => {
    const h = findHeaderRow(s.rows);
    if (h < 0) return;
    const m = guessMapping(s.rows[h], s.rows.slice(h + 1, h + 41));
    const hasAmount = m.amountMode === 'split' ? m.debit >= 0 || m.credit >= 0 : m.amount >= 0;
    if (m.date < 0 || !hasAmount) return;
    const count = applyMapping(s.rows.slice(h + 1), m).rows.length;
    const score = count + (/transaction|register|ledger|spending/i.test(s.name) ? 10000 : 0);
    if (count >= 3 && (!best || score > best.score)) best = { sheetIndex: i, sheetName: s.name, count, score };
  });
  return best && { sheetIndex: best.sheetIndex, sheetName: best.sheetName, count: best.count };
}

/**
 * A list of accounts with their type (and maybe "Closed"), like the Accounts sheet this
 * app exports. Returns Map(lower-case name -> { type, archived }) or null.
 */
export function readAccountList(rows) {
  for (let h = 0; h < Math.min(rows.length, 3); h++) {
    const head = (rows[h] || []).map((v) => str(v).toLowerCase());
    const nameCol = head.findIndex((v) => /^accounts?( name)?$/.test(v));
    const typeCol = head.findIndex((v) => /^(account )?type$/.test(v));
    if (nameCol < 0 || typeCol < 0 || head.some((v) => /date|amount|description/.test(v))) continue; // not a transaction list
    const statusCol = head.findIndex((v) => /^status$|^closed\??$/.test(v));
    const list = new Map();
    let known = 0;
    for (const r of rows.slice(h + 1)) {
      const name = str(r[nameCol]);
      if (!name) continue;
      const t = str(r[typeCol]).toLowerCase();
      const type = ACCOUNT_TYPES.find((x) => x.value === t || x.label.toLowerCase() === t);
      if (type) known++;
      const status = statusCol >= 0 ? str(r[statusCol]).toLowerCase() : '';
      list.set(name.toLowerCase(), { type: type ? type.value : guessTrackerType(t || name), archived: /^(closed|yes|true|x)$/.test(status) });
    }
    if (known && known >= list.size / 2) return list;
  }
  return null;
}

/**
 * Look through a workbook ([{ name, rows }]) for the parts of a tracker.
 * Returns { transactions, history, budget } (each null when not found):
 *   transactions: { sheetIndex, sheetName, count }
 *   history: { sheetName, dates, rows, earlier, goal } (see classifyHistory), only dates up to today
 *   budget: { sheetName, lines } (a line may name its category)
 *   accountList: Map(lower-case name -> { type, archived }) from an accounts sheet, if any
 */
export function analyzeWorkbook(allSheets, today) {
  let accountList = null;
  // An accounts sheet only says what each account is; keep it out of the other searches.
  const sheets = allSheets.map((s) => {
    if (accountList) return s;
    const list = readAccountList(s.rows);
    if (!list) return s;
    accountList = list;
    return { ...s, rows: [] };
  });
  const transactions = findTransactions(sheets);
  const rest = sheets.filter((_, i) => i !== transactions?.sheetIndex);

  let history = null;
  const budgetLike = /budget|plan/i;
  for (const s of rest) {
    if (budgetLike.test(s.name)) continue;
    for (const grid of [readGrid(s.rows), readGrid(transpose(s.rows))]) {
      if (!grid) continue;
      const score = grid.score + (/general|net ?worth|balance|track|summary|asset|account/i.test(s.name) ? 1000 : 0);
      if (!history || score > history.score) history = { ...grid, sheetName: s.name, score };
    }
  }
  if (history) {
    const limit = today; // later columns are placeholders or predictions
    const keep = history.dates.map((d) => d <= limit);
    const cut = (arr) => arr.filter((_, j) => keep[j]);
    const grid = { dates: cut(history.dates), rows: history.rows.map((r) => ({ ...r, values: cut(r.values), texts: cut(r.texts) })) };
    const { rows, earlier } = classifyHistory(grid);
    const goalRow = rows.find((r) => r.kind === 'goal' && /retire/i.test(r.label)) || rows.find((r) => r.kind === 'goal');
    const goal = goalRow ? goalRow.values.filter((v) => v !== null).at(-1) ?? null : null;
    history = grid.dates.length ? { sheetName: history.sheetName, dates: grid.dates, rows, earlier, goal } : null;
  }

  let budget = null;
  const ordered = [...rest].sort((a, b) => Number(budgetLike.test(b.name)) - Number(budgetLike.test(a.name)));
  for (const s of ordered) {
    if (s.name === history?.sheetName) continue;
    const found = readBudget(s.rows);
    if (found) { budget = { sheetName: s.name, ...found }; break; }
  }
  return { transactions, history, budget, accountList };
}

/**
 * Net worth rows written in the sheet compared with what the chosen accounts add up to.
 * accounts: [{ values, type }] (the rows being imported). Returns
 * [{ label, matched, checked, mismatches: [{ date, sheet, ours }] }].
 */
export function checkAgainstSheet(history, accounts, netWorthOf) {
  const out = [];
  const worked = (x) => /net ?worth/i.test(x.label) && !/pred|proj|forecast|estimat|goal|target/i.test(x.label);
  for (const r of history.rows.filter((x) => worked(x) && x.values.some((v) => v !== null))) {
    let matched = 0;
    let checked = 0;
    const mismatches = [];
    history.dates.forEach((date, j) => {
      const sheet = r.values[j];
      const present = accounts.filter((a) => a.values[j] !== null);
      if (sheet === null || !present.length) return;
      const nw = netWorthOf(j);
      checked++;
      if ([nw.nonProperty, nw.total].some((v) => Math.abs(v - sheet) < 1)) matched++;
      else mismatches.push({ date, sheet: round2(sheet), ours: round2(/non|exclud|without/i.test(r.label) ? nw.nonProperty : nw.total) });
    });
    if (checked) out.push({ label: r.label, matched, checked, mismatches });
  }
  return out;
}
