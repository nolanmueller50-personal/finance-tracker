import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { addMonths, monthEndExclusive, monthKey, monthLabel, todayISO } from '../lib/dates.js';
import { monthlySummary, suggestBudget } from '../lib/finance.js';
import { money, parseAmount, round2 } from '../lib/money.js';
import { loadTransactions, transactionDateRange } from '../lib/queries.js';
import { check, supabase } from '../lib/supabase.js';
import { CategorySelect, Empty, Modal, Notice } from '../components/ui.jsx';

/** Monthly budget: line items in groups, each optionally linked to a category for budget-vs-actual. */
export function Budget() {
  const { budgetItems, categories, categoriesById, userId, reload } = useData();
  const [error, setError] = useState('');
  const [filling, setFilling] = useState(false);
  const [done, setDone] = useState('');

  const groups = useMemo(() => {
    const map = new Map();
    for (const it of budgetItems) {
      const g = it.group_name;
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(it);
    }
    return [...map.entries()];
  }, [budgetItems]);

  const kindOf = (it) => categoriesById.get(it.category_id)?.kind || 'expense';
  const sum = (kind) => round2(budgetItems.filter((it) => kindOf(it) === kind).reduce((s, it) => s + Number(it.amount), 0));
  const income = sum('income');
  const expense = sum('expense');
  const savings = sum('savings');

  async function run(fn) {
    try { await fn(); await reload(); } catch (e) { setError(e.message); }
  }
  const update = (id, changes) => run(async () => check(await supabase.from('budget_items').update(changes).eq('id', id)));
  const remove = (id) => run(async () => check(await supabase.from('budget_items').delete().eq('id', id)));
  const add = (group_name) => run(async () => check(await supabase.from('budget_items').insert({
    user_id: userId, group_name, name: '', amount: 0, sort_order: budgetItems.length,
  })));
  const renameGroup = (from, to) => run(async () => check(await supabase.from('budget_items').update({ group_name: to }).eq('group_name', from)));

  return (
    <>
      <div className="page-head">
        <h1>Monthly budget</h1>
        <div className="head-controls">
          <button onClick={() => setFilling(true)}>Fill from my spending</button>
          <button className="primary" onClick={() => {
            const name = window.prompt('Name of the new group (e.g. Home, Insurance, Subscriptions):');
            if (name?.trim()) add(name.trim());
          }}>+ Add group</button>
        </div>
      </div>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      <Notice kind="success" onClose={() => setDone('')}>{done}</Notice>

      <section className="tiles">
        <div className="tile"><div className="tile-label">Planned income</div><div className="tile-value">{money(income)}</div></div>
        <div className="tile"><div className="tile-label">Planned spending</div><div className="tile-value">{money(expense)}</div></div>
        <div className="tile"><div className="tile-label">Planned investing</div><div className="tile-value">{money(savings)}</div></div>
        <div className="tile"><div className="tile-label">Left over</div><div className={`tile-value ${income - expense - savings < 0 ? 'negative' : ''}`}>{money(income - expense - savings)}</div></div>
      </section>

      <p className="muted small">
        Link each line to a category and the Dashboard compares what you actually spent against it.
        Lines in an income category count as income, lines in an investing category count as investing, everything else as spending.
      </p>

      {!groups.length && (
        <Empty>
          No budget yet. The quickest start: <button className="link" onClick={() => setFilling(true)}>fill it from what you actually spend</button>,
          then adjust the amounts. Or click "Add group" to build it by hand.
        </Empty>
      )}

      <div className="budget-groups">
        {groups.map(([group, items]) => (
          <section className="card" key={group}>
            <div className="card-head">
              <GroupName value={group} onSave={(to) => renameGroup(group, to)} />
              <strong>{money(items.reduce((s, it) => s + Number(it.amount), 0))}</strong>
            </div>
            <ul className="budget-items">
              {items.map((it) => (
                <li key={it.id}>
                  <TextField className="b-name" value={it.name} placeholder="Line name" aria-label="Line name" onSave={(name) => update(it.id, { name })} />
                  <CategorySelect className="b-cat" categories={categories} value={it.category_id} emptyLabel="No category" aria-label="Category"
                    onChange={(category_id) => update(it.id, { category_id })} />
                  <TextField className="b-amount num" value={String(Number(it.amount))} inputMode="decimal" aria-label="Monthly amount"
                    onSave={(v) => update(it.id, { amount: parseAmount(v) ?? 0 })} />
                  <button className="icon-btn" aria-label={`Delete ${it.name || 'line'}`} onClick={() => remove(it.id)}>✕</button>
                </li>
              ))}
            </ul>
            <button className="link" onClick={() => add(group)}>+ Add line</button>
          </section>
        ))}
      </div>

      {filling && (
        <FillFromSpending categories={categories} categoriesById={categoriesById} budgetItems={budgetItems} userId={userId}
          onClose={() => setFilling(false)}
          onAdded={async (n) => { await reload(); setFilling(false); setDone(`Added ${n} budget line${n === 1 ? '' : 's'} from your spending. Adjust any amount by typing over it.`); }} />
      )}
    </>
  );
}

const GROUP_FOR_KIND = { income: 'Income', expense: 'Spending', savings: 'Investing & savings' };
const FILL_PERIODS = [3, 6, 12];

/** Suggest a budget line for each category you spend in (or earn / invest in) that has no line yet. */
function FillFromSpending({ categories, categoriesById, budgetItems, userId, onClose, onAdded }) {
  const [period, setPeriod] = useState(3);
  const [data, setData] = useState(null); // { summary, complete: [month keys, newest first], current }
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const range = await transactionDateRange();
      if (!range.first) { setData({ empty: true }); return; }
      const current = monthKey(todayISO());
      const first = monthKey(range.first);
      const from = addMonths(current, -12);
      const txns = await loadTransactions({ from: `${from < first ? first : from}-01`, to: monthEndExclusive(current) });
      const complete = [];
      for (let k = addMonths(current, -1); k >= first && complete.length < 12; k = addMonths(k, -1)) complete.push(k);
      setData({ summary: monthlySummary(txns, categoriesById), complete, current });
    })().catch((e) => setError(e.message));
  }, [categoriesById]);

  // Whole months only; if there's less than one, use this month so far.
  const months = useMemo(() => (data && !data.empty ? (data.complete.length ? data.complete.slice(0, period) : [data.current]) : []), [data, period]);
  const suggestions = useMemo(() => (data && !data.empty ? suggestBudget(data.summary, months, categories, budgetItems) : []),
    [data, months, categories, budgetItems]);
  useEffect(() => {
    setRows(suggestions.map((s) => ({ ...s, on: true, text: String(s.amount) })));
  }, [suggestions]);

  async function add() {
    const chosen = rows.filter((r) => r.on && (parseAmount(r.text) ?? 0) > 0);
    if (!chosen.length) return onClose();
    setBusy(true);
    try {
      check(await supabase.from('budget_items').insert(chosen.map((r, i) => ({
        user_id: userId, group_name: GROUP_FOR_KIND[r.kind], name: r.category.name, category_id: r.category.id,
        amount: parseAmount(r.text), sort_order: budgetItems.length + i,
      }))));
      await onAdded(chosen.length);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const set = (id, changes) => setRows(rows.map((r) => (r.category.id === id ? { ...r, ...changes } : r)));
  const label = months.length > 1 ? `${monthLabel(months.at(-1), true)} – ${monthLabel(months[0], true)}` : months[0] ? monthLabel(months[0]) : '';

  return (
    <Modal title="Fill the budget from your spending" onClose={onClose} wide>
      <Notice kind="error">{error}</Notice>
      {!data || !rows ? <div className="loading-screen">Loading…</div> : data.empty ? (
        <Empty>Import some transactions first, then come back here.</Empty>
      ) : (
        <>
          <div className="head-controls">
            {data.complete.length > 1 && (
              <div className="segmented" role="group" aria-label="Average over">
                {FILL_PERIODS.filter((p, i) => i === 0 || data.complete.length > FILL_PERIODS[i - 1]).map((p) => (
                  <button key={p} type="button" aria-pressed={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{p} months</button>
                ))}
              </div>
            )}
          </div>
          <p className="muted small">
            Monthly average over {label}{months.length < period && data.complete.length ? ` (only ${months.length} full month${months.length === 1 ? '' : 's'} of data)` : ''}
            {!data.complete.length && ' (this month so far; there is no full month yet)'}.
            Spending is rounded up to the next $10. Categories that already have a budget line are left alone.
          </p>
          {rows.length ? (
            <ul className="fill-list">
              {rows.map((r) => (
                <li key={r.category.id}>
                  <label className="check">
                    <input type="checkbox" checked={r.on} onChange={(e) => set(r.category.id, { on: e.target.checked })} />
                    <span>{r.category.name}<span className="muted small"> · {GROUP_FOR_KIND[r.kind]} · averaged {money(r.average)}</span></span>
                  </label>
                  <input className="num" inputMode="decimal" aria-label={`Monthly budget for ${r.category.name}`} value={r.text}
                    onChange={(e) => set(r.category.id, { text: e.target.value })} />
                </li>
              ))}
            </ul>
          ) : <Empty>Every category you've used already has a budget line.</Empty>}
          <div className="form-actions">
            <span className="spacer" />
            <button type="button" onClick={onClose}>Cancel</button>
            <button type="button" className="primary" disabled={busy || !rows.some((r) => r.on)} onClick={add}>
              Add {rows.filter((r) => r.on).length} line{rows.filter((r) => r.on).length === 1 ? '' : 's'}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function TextField({ value, onSave, ...rest }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input {...rest} value={text} onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={() => { if (text !== value) onSave(text.trim()); }} />
  );
}

function GroupName({ value, onSave }) {
  return <TextField className="group-name" value={value} placeholder="Other" aria-label="Group name" onSave={(v) => v && onSave(v)} />;
}
