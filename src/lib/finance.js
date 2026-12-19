import { round2 } from './money.js';

/**
 * Category kinds decide how a category counts in the totals, matching the Excel sheet:
 *  income   - Total Income (payroll, dividends, refunds)
 *  expense  - Total Expense
 *  savings  - Total Investment: money moved to savings/investments minus money taken back out
 *  ignore   - not counted anywhere (opening deposits, moving money between your own accounts)
 */
export const CATEGORY_KINDS = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'savings', label: 'Savings / investing' },
  { value: 'ignore', label: 'Not counted (transfers)' },
];

export const DEFAULT_CATEGORIES = [
  ['Paycheck', 'income'], ['MISC Income', 'income'], ['Dividend', 'income'],
  ['Rent', 'expense'], ['Utilities', 'expense'], ['Groceries', 'expense'], ['Restaurants', 'expense'],
  ['Gas', 'expense'], ['Auto', 'expense'], ['Insurance', 'expense'], ['Phone', 'expense'],
  ['Health', 'expense'], ['Personal Care', 'expense'], ['Clothing', 'expense'], ['Household', 'expense'],
  ['Entertainment', 'expense'], ['Donation', 'expense'], ['Misc Expense', 'expense'],
  ['Investment', 'savings'], ['Reduction of Savings', 'savings'],
  ['Transfer', 'ignore'],
].map(([name, kind], i) => ({ name, kind, sort_order: i }));

/** A best guess for a category name seen for the first time in an imported file. */
export function guessKind(name) {
  const n = name.toLowerCase();
  if (/transfer|initial deposit|opening|credit card payment|payment\/credit|^payments?$|card payment/.test(n)) return 'ignore';
  if (/payroll|paycheck|salary|income|dividend|interest|refund|wages|bonus/.test(n)) return 'income';
  if (/invest|savings|401k|ira|roth|hsa|brokerage/.test(n)) return 'savings';
  return 'expense';
}

// Category names banks and other apps use, and the standard category each one means.
const CATEGORY_SYNONYMS = [
  [/^(grocer(y|ies)|supermarkets?|food & groceries)$/, 'Groceries'],
  [/^(dining|restaurants?( & bars)?|food & drink|fast food|coffee shops?|dining out)$/, 'Restaurants'],
  [/^(gas|gas\/automotive|fuel|gasoline|gas & fuel|gas stations?)$/, 'Gas'],
  [/^(auto|automotive|auto & transport|car|auto maintenance|parking|tolls)$/, 'Auto'],
  [/^(payment\/credit|credit card payments?|payments?|transfers?|internal transfer|balance transfer)$/, 'Transfer'],
  [/^(paychecks?|salary|payroll|income|wages)$/, 'Paycheck'],
  [/^(entertainment( & recreation)?|streaming|subscriptions?|movies & dvds|music)$/, 'Entertainment'],
  [/^(merchandise|shopping|general merchandise|online shopping)$/, 'Misc Expense'],
  [/^(utilities|bills & utilities|gas & electric|electric|water|internet( & cable)?|cable)$/, 'Utilities'],
  [/^(health|medical|healthcare|pharmacy|doctor|dentist|health & wellness|health & fitness)$/, 'Health'],
  [/^(phone|mobile phone|cell phone|telephone)$/, 'Phone'],
  [/^(insurance|auto insurance|car insurance)$/, 'Insurance'],
  [/^(clothing|apparel|clothes)$/, 'Clothing'],
  [/^(home|home improvement|household|home & garden|furnishings)$/, 'Household'],
  [/^(personal care|personal|hair|beauty)$/, 'Personal Care'],
  [/^(charity|gifts & donations|donations?|charitable giving)$/, 'Donation'],
  [/^(rent|mortgage & rent|housing)$/, 'Rent'],
  [/^(interest|dividends?|interest income|dividends & capital gains)$/, 'Dividend'],
];

/**
 * Find the user's category for a name from an imported file: the same name, or the
 * standard category that a bank's name means ("Dining" -> "Restaurants"). Null if none.
 */
export function findCategory(name, categories) {
  const n = name.trim().toLowerCase();
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  if (byName.has(n)) return byName.get(n);
  const target = CATEGORY_SYNONYMS.find(([re]) => re.test(n))?.[1];
  return target ? byName.get(target.toLowerCase()) || null : null;
}

export const ACCOUNT_TYPES = [
  { value: 'checking', label: 'Checking', group: 'cash' },
  { value: 'savings', label: 'Savings', group: 'cash' },
  { value: 'cash', label: 'Cash', group: 'cash' },
  { value: 'investment', label: 'Investment / brokerage', group: 'investments' },
  { value: 'retirement', label: 'Retirement (401k, IRA, Roth)', group: 'investments' },
  { value: 'hsa', label: 'HSA', group: 'investments' },
  { value: 'property', label: 'Home / land / property', group: 'property' },
  { value: 'other_asset', label: 'Other asset', group: 'investments' },
  { value: 'credit_card', label: 'Credit card', group: 'debt' },
  { value: 'loan', label: 'Loan (car, student, personal)', group: 'debt' },
  { value: 'other_debt', label: 'Other debt', group: 'debt' },
  { value: 'mortgage', label: 'Mortgage', group: 'mortgage' },
];

export const NET_WORTH_GROUPS = [
  { key: 'cash', label: 'Cash', total: 'Total cash' },
  { key: 'investments', label: 'Investments', total: 'Total investments' },
  { key: 'property', label: 'Property', total: 'Total property' },
  { key: 'debt', label: 'Debt (non-property)', total: 'Total debt' },
  { key: 'mortgage', label: 'Mortgage', total: 'Total mortgage' },
];

export const accountGroup = (type) => ACCOUNT_TYPES.find((t) => t.value === type)?.group || 'cash';

/** How much a transaction adds to its category's total, shown as a positive number for normal activity. */
export function signedForKind(amount, kind) {
  return kind === 'income' ? Number(amount) : -Number(amount);
}

/**
 * Totals per month, like the SUMIFS grid in the Excel sheet.
 * Returns Map(monthKey -> { byCategory: Map(categoryId -> amount), income, expense, savings, net, afterSavings, uncategorized, uncategorizedCount })
 */
export function monthlySummary(transactions, categoriesById) {
  const months = new Map();
  for (const t of transactions) {
    const key = t.date.slice(0, 7);
    if (!months.has(key)) months.set(key, { byCategory: new Map(), income: 0, expense: 0, savings: 0, uncategorized: 0, uncategorizedCount: 0 });
    const m = months.get(key);
    const cat = t.category_id ? categoriesById.get(t.category_id) : null;
    if (!cat) { m.uncategorized += Number(t.amount); m.uncategorizedCount++; continue; }
    if (cat.kind === 'ignore') continue;
    const v = signedForKind(t.amount, cat.kind);
    m.byCategory.set(cat.id, round2((m.byCategory.get(cat.id) || 0) + v));
    m[cat.kind] = round2(m[cat.kind] + v);
  }
  for (const m of months.values()) {
    m.net = round2(m.income - m.expense);
    m.afterSavings = round2(m.net - m.savings);
  }
  return months;
}

/**
 * Average per month over several months of a monthlySummary(). Months with no
 * transactions count as zero, so pass only months the tracker covers.
 * Returns the same shape as one month, plus `count` (how many months were averaged).
 */
export function averageSummary(summary, monthKeys) {
  const count = monthKeys.length || 1;
  const byCategory = new Map();
  const totals = { income: 0, expense: 0, savings: 0, uncategorizedCount: 0 };
  for (const key of monthKeys) {
    const m = summary.get(key);
    if (!m) continue;
    for (const [id, v] of m.byCategory) byCategory.set(id, (byCategory.get(id) || 0) + v);
    for (const k of Object.keys(totals)) totals[k] += m[k];
  }
  for (const [id, v] of byCategory) byCategory.set(id, round2(v / count));
  const income = round2(totals.income / count);
  const expense = round2(totals.expense / count);
  const savings = round2(totals.savings / count);
  const net = round2(income - expense);
  return { byCategory, income, expense, savings, net, afterSavings: round2(net - savings), uncategorizedCount: totals.uncategorizedCount, count: monthKeys.length };
}

/** Budget amount per category id, from the budget line items. */
export function budgetByCategory(items) {
  const map = new Map();
  for (const it of items) {
    if (!it.category_id) continue;
    map.set(it.category_id, round2((map.get(it.category_id) || 0) + Number(it.amount)));
  }
  return map;
}

/**
 * Net worth for one snapshot. balances: Map(accountId -> balance), accounts: [{ id, type }].
 * Debts and mortgages are entered as positive amounts owed.
 */
export function netWorth(balances, accounts) {
  const groups = { cash: 0, investments: 0, property: 0, debt: 0, mortgage: 0 };
  for (const a of accounts) {
    const b = balances.get(a.id);
    if (b === undefined || b === null) continue;
    groups[accountGroup(a.type)] += Number(b);
  }
  for (const k of Object.keys(groups)) groups[k] = round2(groups[k]);
  const nonProperty = round2(groups.cash + groups.investments - groups.debt);
  const total = round2(nonProperty + groups.property - groups.mortgage);
  return { ...groups, nonProperty, total };
}

/**
 * The snapshot each one is compared against for "since start of year", as in the
 * Excel sheet: the latest snapshot on or before January 1 of that snapshot's year
 * (a January 1 snapshot is compared with the year before).
 */
export function yearStartBaseline(snapshot, snapshots) {
  const jan1 = `${snapshot.date.slice(0, 4)}-01-01`;
  let best = null;
  for (const s of snapshots) {
    if (s.date < snapshot.date && s.date <= jan1 && (!best || s.date > best.date)) best = s;
  }
  return best;
}

/** Guess an account type from its name, e.g. for accounts named in a multi-account export. */
export function guessAccountType(name) {
  const n = String(name || '').toLowerCase();
  if (/credit|card|visa|mastercard|amex|discover|sapphire|freedom|venture|quicksilver/.test(n)) return 'credit_card';
  if (/mortgage/.test(n)) return 'mortgage';
  if (/loan|auto|student/.test(n)) return 'loan';
  if (/401|403|ira|roth|retire|pension|tsp/.test(n)) return 'retirement';
  if (/hsa|health sav/.test(n)) return 'hsa';
  if (/brokerage|invest|stock|fidelity|vanguard|schwab|robinhood/.test(n)) return 'investment';
  if (/saving|money market|mmkt/.test(n)) return 'savings';
  return 'checking';
}

/**
 * Budget lines suggested from actual spending: for each income, spending and
 * investing category that has no budget line yet, the monthly average over
 * `monthKeys` (from a monthlySummary). Spending is rounded up to the next $10,
 * income and investing to the nearest $10.
 * Returns [{ category, kind, average, amount }], largest first within each kind.
 */
export function suggestBudget(summary, monthKeys, categories, budgetItems) {
  const linked = new Set(budgetItems.map((it) => it.category_id).filter(Boolean));
  const avg = averageSummary(summary, monthKeys);
  const out = [];
  for (const c of categories) {
    if (!['income', 'expense', 'savings'].includes(c.kind) || linked.has(c.id)) continue;
    const average = avg.byCategory.get(c.id) || 0;
    if (average <= 0) continue;
    const amount = c.kind === 'expense' ? Math.ceil(average / 10) * 10 : Math.max(10, Math.round(average / 10) * 10);
    out.push({ category: c, kind: c.kind, average, amount });
  }
  const order = { income: 0, expense: 1, savings: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.amount - a.amount);
}
