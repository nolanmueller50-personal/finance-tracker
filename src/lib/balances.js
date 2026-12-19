// Statement ending balances -> net worth updates.
import { accountGroup } from './finance.js';
import { round2 } from './money.js';

/** How many days apart a statement and a balance update can be and still count as the same update. */
export const SAME_UPDATE_DAYS = 7;

const dayNumber = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000;

/**
 * The closing balance from rows that carry a running balance (a Balance column).
 * Takes the newest date; when several rows share it, the one the bank listed last
 * in time (files are newest-first or oldest-first, judged from the dates).
 * Returns { amount, date } or null.
 */
export function endingBalanceFromRows(rows) {
  const withBalance = rows.filter((r) => r.balance !== null && r.balance !== undefined && Number.isFinite(r.balance) && r.date);
  if (!withBalance.length) return null;
  const newestFirst = withBalance[0].date > withBalance.at(-1).date;
  const latest = withBalance.reduce((max, r) => (r.date > max ? r.date : max), '');
  const same = withBalance.filter((r) => r.date === latest);
  const pickRow = newestFirst ? same[0] : same.at(-1);
  return { amount: round2(pickRow.balance), date: latest };
}

/**
 * A bank's balance in the way net worth stores it: debts (cards, loans, mortgages)
 * as the positive amount owed, whatever sign the bank used.
 */
export function balanceForAccount(amount, type) {
  const group = accountGroup(type);
  return round2(group === 'debt' || group === 'mortgage' ? Math.abs(amount) : amount);
}

/**
 * Where a balance dated `date` should go, given snapshots (oldest first, each with
 * balances: Map). Returns:
 *  { target } — an existing update within SAME_UPDATE_DAYS (closest wins), or
 *  { target: null, carryFrom } — a new update on `date`, copying the other accounts'
 *    balances from carryFrom (the latest update on or before that date, or null).
 */
export function planBalanceUpdate(snapshots, date) {
  let target = null;
  let bestGap = Infinity;
  for (const s of snapshots) {
    const gap = Math.abs(dayNumber(s.date) - dayNumber(date));
    if (gap <= SAME_UPDATE_DAYS && (gap < bestGap || (gap === bestGap && s.date > target.date))) { target = s; bestGap = gap; }
  }
  if (target) return { target, carryFrom: null };
  const carryFrom = snapshots.filter((s) => s.date <= date).at(-1) || null;
  return { target: null, carryFrom };
}

/**
 * The balances a new update starts with when carried over from `from`:
 * every account still open, except the ones being set now.
 * Returns [{ account_id, balance }].
 */
export function carriedBalances(from, accounts, settingIds) {
  if (!from) return [];
  const open = new Set(accounts.filter((a) => !a.archived).map((a) => a.id));
  return [...from.balances].filter(([id]) => open.has(id) && !settingIds.has(id)).map(([account_id, balance]) => ({ account_id, balance }));
}

/**
 * Later updates that have no balance at all for an account, up to the next one that
 * does: they get the balance carried forward, as "Update balances" would pre-fill it.
 * Returns the snapshots to fill.
 */
export function laterGaps(snapshots, fromDate, accountId) {
  const out = [];
  for (const s of snapshots) {
    if (s.date <= fromDate) continue;
    if (s.balances.has(accountId)) break;
    out.push(s);
  }
  return out;
}
