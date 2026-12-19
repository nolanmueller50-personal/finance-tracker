// Export everything to an Excel workbook laid out like the original home-made tracker,
// so it can be opened in Excel or uploaded to Google Sheets (and imported back here):
//  - General tracking: one column per balance update (newest first), one row per account,
//    "Total ..." rows per group, net worth rows, % rows, retirement goal, notes
//  - Transaction tracking: the transactions plus a month-by-category SUMIFS grid
//  - Budget: line items, "Total <group>" rows and what's left over
//  - Accounts: each account's type and whether it is closed
// Totals are live formulas. Each formula cell also carries its value worked out here,
// so the numbers show (and import back) before a spreadsheet program recalculates.

import { ACCOUNT_TYPES, NET_WORTH_GROUPS, accountGroup, monthlySummary, netWorth } from './finance.js';
import { addMonths } from './dates.js';
import { round2 } from './money.js';

const MONEY = '#,##0.00';
const PCT = '0.0%';
const DATE = 'm/d/yyyy';
const MONTH = 'mmm yyyy';

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const asDate = (iso) => new Date(`${iso}T00:00:00Z`);
const bold = (value) => ({ value, bold: true });
const formula = (f, cached, extra = {}) => ({ f, cached, ...extra });

/** Rows from one sheet's builder: cells are null, a value, or { value, format, bold } or { f, cached, format, bold }. */
function sheet(name, rows, options = {}) {
  return { name, rows, ...options };
}

function generalTracking({ accounts, snapshots, settings }) {
  const snaps = [...snapshots].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // newest first, like the sheet
  const n = snaps.length;
  const cols = snaps.map((_, j) => colName(j + 1));
  const rows = [[bold('Date'), ...snaps.map((s) => ({ value: asDate(s.date), format: DATE, bold: true }))]];
  const nw = snaps.map((s) => netWorth(s.balances, accounts));
  const withHistory = accounts.filter((a) => snaps.some((s) => s.balances.has(a.id)));
  const totalRow = {};

  for (const g of NET_WORTH_GROUPS) {
    const list = withHistory.filter((a) => accountGroup(a.type) === g.key);
    if (!list.length) continue;
    const first = rows.length + 1;
    for (const a of list) {
      rows.push([a.name, ...snaps.map((s) => (s.balances.has(a.id) ? { value: Number(s.balances.get(a.id)), format: MONEY } : null))]);
    }
    const last = rows.length;
    totalRow[g.key] = rows.length + 1;
    rows.push([bold(g.total), ...cols.map((c, j) => formula(`SUM(${c}${first}:${c}${last})`, nw[j][g.key], { format: MONEY, bold: true }))]);
  }

  const ref = (key, c) => (totalRow[key] ? `${c}${totalRow[key]}` : '0');
  const nonPropertyRow = rows.length + 1;
  rows.push([bold('Non property Net Worth'), ...cols.map((c, j) => formula(`${ref('cash', c)}+${ref('investments', c)}-${ref('debt', c)}`, nw[j].nonProperty, { format: MONEY, bold: true }))]);
  rows.push([bold('Total Net Worth'), ...cols.map((c, j) => formula(`${c}${nonPropertyRow}+${ref('property', c)}-${ref('mortgage', c)}`, nw[j].total, { format: MONEY, bold: true }))]);

  // Change since the previous (older) update, which is the column to the right.
  const change = (j) => (j + 1 < n ? round2(nw[j].nonProperty - nw[j + 1].nonProperty) : null);
  rows.push(['$ Increase', ...cols.map((c, j) => (j + 1 < n ? formula(`${c}${nonPropertyRow}-${cols[j + 1]}${nonPropertyRow}`, change(j), { format: MONEY }) : null))]);
  rows.push(['% Increase', ...cols.map((c, j) => {
    if (j + 1 >= n) return null;
    const prev = nw[j + 1].nonProperty;
    const older = `${cols[j + 1]}${nonPropertyRow}`;
    return formula(`IF(${older}=0,"",(${c}${nonPropertyRow}-${older})/ABS(${older}))`, prev ? change(j) / Math.abs(prev) : '', { format: PCT });
  })]);

  const goal = Number(settings?.retirement_goal) || 0;
  if (goal > 0) {
    const goalRow = rows.length + 2;
    rows.push(['% to retirement', ...cols.map((c, j) => formula(`${c}${nonPropertyRow}/${c}${goalRow}`, nw[j].nonProperty / goal, { format: PCT }))]);
    rows.push(['Retirement goal', ...cols.map(() => ({ value: goal, format: MONEY }))]);
  }

  const text = (field) => snaps.map((s) => (s[field] ? String(s[field]) : null));
  rows.push(['Salary / income', ...text('income_note')]);
  rows.push(['Notes', ...text('notes')]);
  rows.push(['Goals for next year', ...text('goals')]);

  return sheet('General tracking', rows, { widths: [28, ...cols.map(() => 14)], stickyRows: 1, stickyColumns: 1 });
}

function transactionTracking({ accounts, categories, transactions }) {
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const txs = [...transactions].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const head = ['Account Name', 'Processed Date', 'Description', 'Check Number', 'Credit or Debit', 'Amount', 'Transaction', 'CATEGORY', 'Note'];
  const rows = [head.map(bold)];
  for (const t of txs) {
    const amount = Number(t.amount);
    rows.push([
      accountName.get(t.account_id) || '', { value: asDate(t.date), format: DATE }, t.description || '', t.check_number || null,
      amount < 0 ? 'Debit' : 'Credit', { value: Math.abs(amount), format: MONEY }, t.payee || '', byId.get(t.category_id)?.name || '', t.note || null,
    ]);
  }

  // The month-by-category grid to the right (like the SUMIFS block in the original sheet).
  const G = 10; // column K; column J stays empty
  const months = [];
  if (txs.length) {
    const first = txs.at(-1).date.slice(0, 7);
    for (let m = txs[0].date.slice(0, 7); m >= first; m = addMonths(m, -1)) months.push(m);
  }
  const summary = monthlySummary(txs, byId);
  const used = new Set(txs.map((t) => t.category_id));
  const kinds = ['income', 'expense', 'savings'];
  const grid = [[bold('Category'), bold('Total'), ...months.map((m) => ({ value: asDate(`${m}-01`), format: MONTH, bold: true }))]];
  const monthCols = months.map((_, j) => colName(G + 2 + j));
  const totalCol = colName(G + 1);
  const range = (r) => (monthCols.length ? `SUM(${monthCols[0]}${r}:${monthCols.at(-1)}${r})` : '0');
  const span = {};
  const sumifs = (r, c, side) => `SUMIFS($F:$F,$H:$H,$${colName(G)}${r},$E:$E,"${side}",$B:$B,">="&${c}$1,$B:$B,"<"&EDATE(${c}$1,1))`;
  for (const kind of kinds) {
    const cats = categories.filter((c) => c.kind === kind && used.has(c.id));
    if (!cats.length) continue;
    const from = grid.length + 1;
    for (const c of cats) {
      const r = grid.length + 1;
      const [plus, minus] = kind === 'income' ? ['Credit', 'Debit'] : ['Debit', 'Credit'];
      const values = months.map((m) => summary.get(m)?.byCategory.get(c.id) || 0);
      grid.push([c.name, formula(range(r), round2(values.reduce((s, v) => s + v, 0)), { format: MONEY }),
        ...monthCols.map((col, j) => formula(`${sumifs(r, col, plus)}-${sumifs(r, col, minus)}`, values[j], { format: MONEY }))]);
    }
    span[kind] = [from, grid.length];
  }
  grid.push([]);
  const totals = {};
  const kindTotal = (label, kind) => {
    totals[kind] = grid.length + 1;
    const cached = (m) => (m ? m[kind] : 0);
    const f = (col) => (span[kind] ? `SUM(${col}${span[kind][0]}:${col}${span[kind][1]})` : '0');
    const values = months.map((m) => cached(summary.get(m)));
    grid.push([bold(label), formula(f(totalCol), round2(values.reduce((s, v) => s + v, 0)), { format: MONEY, bold: true }),
      ...monthCols.map((col, j) => formula(f(col), values[j], { format: MONEY, bold: true }))]);
  };
  kindTotal('Total Income', 'income');
  kindTotal('Total expense', 'expense');
  kindTotal('Total Investment', 'savings');
  const derived = (label, f, value) => {
    const values = months.map((m) => { const s = summary.get(m); return s ? value(s) : 0; });
    grid.push([bold(label), formula(f(totalCol), round2(values.reduce((s, v) => s + v, 0)), { format: MONEY, bold: true }),
      ...monthCols.map((col, j) => formula(f(col), values[j], { format: MONEY, bold: true }))]);
  };
  derived('NET Money', (c) => `${c}${totals.income}-${c}${totals.expense}`, (s) => s.net);
  derived('Left after investing', (c) => `${c}${totals.income}-${c}${totals.expense}-${c}${totals.savings}`, (s) => s.afterSavings);

  for (let i = 0; i < grid.length; i++) {
    rows[i] = rows[i] || [];
    while (rows[i].length < G) rows[i].push(null);
    rows[i].push(...grid[i]);
  }
  return sheet('Transaction tracking', rows, {
    widths: [20, 12, 48, 8, 10, 12, 20, 20, 24, 3, 22, 13, ...monthCols.map(() => 12)],
    stickyRows: 1,
  });
}

function budgetSheet({ budgetItems, categories }) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map();
  for (const it of budgetItems) {
    const g = it.group_name || 'Budget';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  }
  const rows = [[bold('Label'), bold('Monthly budget'), bold('Category')]];
  const incomeCells = [];
  const otherCells = [];
  let income = 0;
  let other = 0;
  for (const [group, items] of groups) {
    const from = rows.length + 1;
    for (const it of items) {
      const cat = byId.get(it.category_id);
      const amount = Number(it.amount);
      (cat?.kind === 'income' ? incomeCells : otherCells).push(`B${rows.length + 1}`);
      if (cat?.kind === 'income') income += amount; else other += amount;
      rows.push([it.name || '(no name)', { value: amount, format: MONEY }, cat?.name || null]);
    }
    const total = round2(items.reduce((s, it) => s + Number(it.amount), 0));
    rows.push([bold(`Total ${group}`), formula(`SUM(B${from}:B${rows.length})`, total, { format: MONEY, bold: true }), null]);
  }
  if (budgetItems.length) {
    const sum = (cells) => (cells.length ? `SUM(${cells.join(',')})` : '0');
    rows.push([]);
    rows.push([bold('Total left over'), formula(`${sum(incomeCells)}-${sum(otherCells)}`, round2(income - other), { format: MONEY, bold: true }), null]);
  }
  return sheet('Budget', rows, { widths: [30, 16, 22], stickyRows: 1 });
}

function accountsSheet({ accounts, snapshots }) {
  const label = new Map(ACCOUNT_TYPES.map((t) => [t.value, t.label]));
  const newest = [...snapshots].sort((a, b) => (a.date < b.date ? 1 : -1));
  const rows = [['Account', 'Type', 'Status', 'Latest balance', 'As of'].map(bold)];
  for (const a of accounts) {
    const s = newest.find((x) => x.balances.has(a.id));
    rows.push([a.name, label.get(a.type) || a.type, a.archived ? 'Closed' : 'Open',
      s ? { value: Number(s.balances.get(a.id)), format: MONEY } : null, s ? { value: asDate(s.date), format: DATE } : null]);
  }
  return sheet('Accounts', rows, { widths: [28, 28, 10, 15, 12], stickyRows: 1 });
}

/**
 * The workbook as plain sheets: [{ name, rows, widths, stickyRows, stickyColumns }].
 * data: { accounts, categories, snapshots (with balances Maps), transactions, budgetItems, settings }.
 */
export function buildWorkbook(data) {
  return [generalTracking(data), transactionTracking(data), budgetSheet(data), accountsSheet(data)];
}

/**
 * Turn buildWorkbook() sheets into write-excel-file input, plus the worked-out value of
 * every formula cell: cached[sheetIndex] = Map(cellRef -> number | string).
 */
export function toWriteExcel(sheets) {
  const cached = [];
  const out = sheets.map((s) => {
    const values = new Map();
    cached.push(values);
    const data = s.rows.map((row, r) => row.map((cell, c) => {
      if (cell === null || cell === undefined || cell === '') return null;
      if (typeof cell !== 'object' || cell instanceof Date) return toCell(cell);
      const style = { ...(cell.format ? { format: cell.format } : {}), ...(cell.bold ? { fontWeight: 'bold' } : {}) };
      if (cell.f) {
        if (cell.cached !== undefined && cell.cached !== null) values.set(`${colName(c)}${r + 1}`, typeof cell.cached === 'number' ? round6(cell.cached) : cell.cached);
        return { type: 'Formula', value: cell.f, ...style };
      }
      return { ...toCell(cell.value), ...style };
    }));
    return {
      sheet: s.name, data,
      columns: (s.widths || []).map((width) => ({ width })),
      ...(s.stickyRows ? { stickyRowsCount: s.stickyRows } : {}),
      ...(s.stickyColumns ? { stickyColumnsCount: s.stickyColumns } : {}),
    };
  });
  return { sheets: out, cached };
}

const round6 = (n) => Math.round(n * 1e6) / 1e6;

function toCell(v) {
  if (v instanceof Date) return { type: Date, value: v, format: DATE };
  if (typeof v === 'number') return { type: Number, value: v };
  return { type: String, value: String(v) };
}

const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Put the worked-out values into the formula cells of a written .xlsx (zip bytes), and ask
 * the spreadsheet program to recalculate when it opens the file. fflate: { unzipSync, zipSync, strFromU8, strToU8 }.
 */
export function addCachedValues(bytes, cached, fflate) {
  const files = fflate.unzipSync(bytes);
  cached.forEach((values, i) => {
    const path = `xl/worksheets/sheet${i + 1}.xml`;
    if (!files[path] || !values.size) return;
    const xml = fflate.strFromU8(files[path]).replace(/<c r="([A-Z]+\d+)"([^>]*)><f>([^<]*)<\/f><\/c>/g, (all, ref, attrs, f) => {
      if (!values.has(ref)) return all;
      const v = values.get(ref);
      return typeof v === 'number'
        ? `<c r="${ref}"${attrs}><f>${f}</f><v>${v}</v></c>`
        : `<c r="${ref}"${attrs} t="str"><f>${f}</f><v>${xmlEscape(v)}</v></c>`;
    });
    files[path] = fflate.strToU8(xml);
  });
  if (files['xl/workbook.xml']) {
    files['xl/workbook.xml'] = fflate.strToU8(fflate.strFromU8(files['xl/workbook.xml']).replace('<calcPr/>', '<calcPr fullCalcOnLoad="1"/>'));
  }
  return fflate.zipSync(files);
}

/** Load everything, build the workbook and download it. Returns a short summary for the page. */
export async function downloadWorkbook(data, fileName) {
  const [{ default: writeExcelFile }, fflate] = await Promise.all([import('write-excel-file/browser'), import('fflate')]);
  const { sheets, cached } = toWriteExcel(buildWorkbook(data));
  const written = new Uint8Array(await (await writeExcelFile(sheets).toBlob()).arrayBuffer());
  const bytes = addCachedValues(written, cached, fflate);
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
