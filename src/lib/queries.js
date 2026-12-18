import { check, fetchAll, supabase } from './supabase.js';

const TX_FIELDS = 'id, account_id, date, description, payee, amount, category_id, note, check_number, import_batch_id';

/** Transactions, newest first. All filters are optional. `to` is exclusive. */
export function loadTransactions({ from, to, accountId, categoryId, uncategorized, search } = {}) {
  return fetchAll(() => {
    let q = supabase.from('transactions').select(TX_FIELDS);
    if (from) q = q.gte('date', from);
    if (to) q = q.lt('date', to);
    if (accountId) q = q.eq('account_id', accountId);
    if (uncategorized) q = q.is('category_id', null);
    else if (categoryId) q = q.eq('category_id', categoryId);
    if (search) {
      const s = search.replace(/[%,()*"\\]/g, ' ').trim();
      if (s) q = q.or(['description', 'payee', 'note'].map((f) => `${f}.ilike."%${s}%"`).join(','));
    }
    return q.order('date', { ascending: false }).order('id');
  });
}

/** First and last transaction dates, or nulls when there are none yet. */
export async function transactionDateRange() {
  const [first] = check(await supabase.from('transactions').select('date').order('date').limit(1));
  const [last] = check(await supabase.from('transactions').select('date').order('date', { ascending: false }).limit(1));
  return { first: first?.date || null, last: last?.date || null };
}

export async function countUncategorized() {
  const { count, error } = await supabase.from('transactions').select('id', { count: 'exact', head: true }).is('category_id', null);
  if (error) throw new Error(error.message);
  return count || 0;
}

/** Snapshots oldest first, each with balances: Map(accountId -> number). */
export async function loadSnapshots() {
  const [snaps, balances] = await Promise.all([
    fetchAll(() => supabase.from('net_worth_snapshots').select('*').order('date').order('id')),
    fetchAll(() => supabase.from('snapshot_balances').select('snapshot_id, account_id, balance').order('snapshot_id').order('account_id')),
  ]);
  const bySnap = new Map(snaps.map((s) => [s.id, new Map()]));
  for (const b of balances) bySnap.get(b.snapshot_id)?.set(b.account_id, Number(b.balance));
  return snaps.map((s) => ({ ...s, balances: bySnap.get(s.id) }));
}
