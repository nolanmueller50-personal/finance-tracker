// Month-by-month totals for averages (Budget, retirement estimate).

import { addMonths, monthEndExclusive, monthKey, todayISO } from './dates.js';
import { monthlySummary } from './finance.js';
import { loadTransactions, transactionDateRange } from './queries.js';

/**
 * Up to 12 whole months of totals per category: { summary, complete: [month keys, newest
 * first, before this month], current } or { empty: true } when there are no transactions.
 */
export async function loadMonthlyHistory(categoriesById) {
  const range = await transactionDateRange();
  if (!range.first) return { empty: true };
  const current = monthKey(todayISO());
  const first = monthKey(range.first);
  const from = addMonths(current, -12);
  const txns = await loadTransactions({ from: `${from < first ? first : from}-01`, to: monthEndExclusive(current) });
  const complete = [];
  for (let k = addMonths(current, -1); k >= first && complete.length < 12; k = addMonths(k, -1)) complete.push(k);
  return { summary: monthlySummary(txns, categoriesById), complete, current };
}

/** The months to average over: whole months only, or this month so far when there's none yet. */
export const monthsFor = (data, period) => (data && !data.empty ? (data.complete.length ? data.complete.slice(0, period) : [data.current]) : []);

