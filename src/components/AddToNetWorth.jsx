import { useEffect, useMemo, useState } from 'react';
import { carriedBalances, laterGaps, planBalanceUpdate } from '../lib/balances.js';
import { loadSnapshots } from '../lib/queries.js';
import { check, supabase } from '../lib/supabase.js';
import { formatDate } from '../lib/dates.js';
import { money, parseAmount } from '../lib/money.js';
import { Notice } from './ui.jsx';

/**
 * After an import: offer to record each statement's ending balance in net worth.
 * balances: [{ accountId, name, type, amount, date }] (amount already in net-worth form:
 * debts as the positive amount owed).
 */
export function AddToNetWorth({ balances, accounts, userId }) {
  const [snapshots, setSnapshots] = useState(null);
  const [rows, setRows] = useState(() => balances.map((b) => ({ ...b, value: String(b.amount), include: true })));
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { loadSnapshots().then(setSnapshots).catch((e) => setError(e.message)); }, []);

  const plans = useMemo(() => (snapshots ? rows.map((r) => {
    const plan = r.date ? planBalanceUpdate(snapshots, r.date) : null;
    const current = plan?.target?.balances.get(r.accountId);
    const value = parseAmount(r.value);
    const gaps = plan ? laterGaps(snapshots, plan.target ? plan.target.date : r.date, r.accountId) : [];
    return { ...plan, gaps, already: current !== undefined && value !== null && Math.abs(Number(current) - value) < 0.005 };
  }) : []), [snapshots, rows]);

  if (!snapshots) return null;
  const todo = rows.filter((r, i) => r.include && !plans[i].already && r.date && parseAmount(r.value) !== null);
  const set = (i, changes) => setRows(rows.map((r, j) => (j === i ? { ...r, ...changes } : r)));

  async function save() {
    setBusy(true);
    setError('');
    try {
      // Work on a fresh copy, adding any update made here, so several accounts land in the same one.
      const list = await loadSnapshots();
      const done = new Set();
      for (const r of todo) {
        const { target, carryFrom } = planBalanceUpdate(list, r.date);
        const balance = parseAmount(r.value);
        let snap = target;
        let carried = [];
        if (!snap) {
          const made = check(await supabase.from('net_worth_snapshots').insert({ user_id: userId, date: r.date }).select().single());
          carried = carriedBalances(carryFrom, accounts, new Set(todo.map((t) => t.accountId)));
          snap = { ...made, balances: new Map(carried.map((c) => [c.account_id, c.balance])) };
          list.push(snap);
          list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        }
        // Newer updates without this account at all get the balance carried forward.
        const gaps = laterGaps(list, snap.date, r.accountId);
        const upserts = [
          ...carried.map((b) => ({ ...b, snapshot_id: snap.id })),
          ...[snap, ...gaps].map((g) => ({ account_id: r.accountId, balance, snapshot_id: g.id })),
        ].map((b) => ({ ...b, user_id: userId }));
        check(await supabase.from('snapshot_balances').upsert(upserts, { onConflict: 'snapshot_id,account_id' }));
        for (const g of [snap, ...gaps]) g.balances.set(r.accountId, balance);
        done.add(snap.date);
      }
      setSaved([...done].sort());
      setSnapshots(list);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (saved) {
    return (
      <Notice kind="success">
        Added to net worth (update of {saved.map(formatDate).join(', ')}). <a href="#networth">See net worth →</a>
      </Notice>
    );
  }

  const allAlready = rows.every((r, i) => plans[i].already);
  if (allAlready) {
    return <p className="muted small">The statement's ending balance is already in your net worth.</p>;
  }

  return (
    <section className="card add-networth">
      <h2>Add the ending balance to net worth?</h2>
      <p className="muted small">
        The statement shows what the account held at the end. Adding it saves typing it in "Update balances".
        Debts are shown as the amount owed.
      </p>
      <ul className="plain-list">
        {rows.map((r, i) => {
          const p = plans[i];
          return (
            <li key={r.accountId}>
              <label className="check">
                {rows.length > 1 && <input type="checkbox" checked={r.include} onChange={(e) => set(i, { include: e.target.checked })} />}
                <strong>{r.name}</strong>
              </label>
              <span className="balance-controls">
                <input aria-label={`Ending balance for ${r.name}`} inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} />
                <input aria-label={`Balance date for ${r.name}`} type="date" value={r.date || ''} onChange={(e) => set(i, { date: e.target.value })} />
              </span>
              <span className="muted small">
                {p.already ? 'Already in net worth.'
                  : p.target ? `Goes into your balance update of ${formatDate(p.target.date)}.`
                    : p.carryFrom ? `Starts a new balance update on ${formatDate(r.date)}; your other accounts carry over from ${formatDate(p.carryFrom.date)}.`
                      : `Starts your first balance update, on ${formatDate(r.date)}.`}
                {!p.already && p.gaps.length > 0 && ` Also carried into your newer update${p.gaps.length > 1 ? 's' : ''} (${p.gaps.map((g) => formatDate(g.date)).join(', ')}), which ${p.gaps.length > 1 ? "don't" : "doesn't"} have this account yet.`}
              </span>
            </li>
          );
        })}
      </ul>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      <div className="form-actions">
        <span className="muted small">Retirement, HSA, property and loans still need updating by hand now and then.</span>
        <span className="spacer" />
        <button className="primary" disabled={busy || !todo.length} onClick={save}>
          {todo.length === 1 ? `Add ${money(parseAmount(todo[0].value))} to net worth` : 'Add to net worth'}
        </button>
      </div>
    </section>
  );
}
