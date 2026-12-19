import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { monthLabel } from '../lib/dates.js';
import { averageSummary, suggestBudget } from '../lib/finance.js';
import { money, money0, parseAmount, round2 } from '../lib/money.js';
import { loadMonthlyHistory, monthsFor } from '../lib/history.js';
import { check, supabase } from '../lib/supabase.js';
import { CategorySelect, Empty, Modal, Notice } from '../components/ui.jsx';
import { DonutChart } from '../components/DonutChart.jsx';

/** Monthly budget: line items in groups, each optionally linked to a category for budget-vs-actual. */
export function Budget() {
  const { budgetItems, categories, categoriesById, userId, reload } = useData();
  const [error, setError] = useState('');
  const [filling, setFilling] = useState(false);
  const [done, setDone] = useState('');
  // "Compare with what you actually spent": 0 = off, else months to average over (remembered).
  const [avgPeriod, setAvgPeriod] = useState(() => Number(localStorage.getItem('budgetAverage')) || 0);
  const [history, setHistory] = useState(null);
  useEffect(() => {
    if (!avgPeriod || history) return;
    loadMonthlyHistory(categoriesById).then(setHistory).catch((e) => setError(e.message));
  }, [avgPeriod, history, categoriesById]);
  const chooseAverage = (n) => { setAvgPeriod(n); localStorage.setItem('budgetAverage', String(n)); };
  const avgMonths = useMemo(() => monthsFor(history, avgPeriod), [history, avgPeriod]);
  const avg = useMemo(() => (avgPeriod && history && !history.empty ? averageSummary(history.summary, avgMonths) : null), [avgPeriod, history, avgMonths]);
  const linesPerCategory = useMemo(() => {
    const n = new Map();
    for (const it of budgetItems) if (it.category_id) n.set(it.category_id, (n.get(it.category_id) || 0) + 1);
    return n;
  }, [budgetItems]);
  /** Average a group actually came to: each linked category counted once. */
  const groupAverage = (items) => round2([...new Set(items.map((it) => it.category_id).filter(Boolean))].reduce((t, id) => t + (avg.byCategory.get(id) || 0), 0));

  const groups = useMemo(() => {
    const map = new Map();
    for (const it of budgetItems) {
      const g = it.group_name;
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(it);
    }
    return [...map.entries()];
  }, [budgetItems]);

  // Amounts being typed count straight away (totals and the chart follow as you type).
  const [drafts, setDrafts] = useState({});
  const amountOf = (it) => (drafts[it.id] !== undefined ? drafts[it.id] : Number(it.amount));
  const kindOf = (it) => categoriesById.get(it.category_id)?.kind || 'expense';
  const sum = (kind) => round2(budgetItems.filter((it) => kindOf(it) === kind).reduce((s, it) => s + amountOf(it), 0));
  const income = sum('income');
  const expense = sum('expense');
  const savings = sum('savings');

  async function run(fn) {
    try { await fn(); await reload(); } catch (e) { setError(e.message); }
  }
  const update = (id, changes) => run(async () => {
    check(await supabase.from('budget_items').update(changes).eq('id', id));
    setDrafts(({ [id]: _, ...rest }) => rest);
  });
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
        <div className="tile"><div className="tile-label">Planned income</div><div className="tile-value">{money(income)}</div>{avg && <div className="tile-sub">Averaged {money(avg.income)}</div>}</div>
        <div className="tile"><div className="tile-label">Planned spending</div><div className="tile-value">{money(expense)}</div>{avg && <div className="tile-sub">Averaged {money(avg.expense)}</div>}</div>
        <div className="tile"><div className="tile-label">Planned investing</div><div className="tile-value">{money(savings)}</div>{avg && <div className="tile-sub">Averaged {money(avg.savings)}</div>}</div>
        <div className="tile"><div className="tile-label">Left over</div><div className={`tile-value ${income - expense - savings < 0 ? 'negative' : ''}`}>{money(income - expense - savings)}</div>{avg && <div className="tile-sub">Averaged {money(avg.afterSavings)}</div>}</div>
      </section>

      <div className="average-bar">
        <span className="small">Compare with what you actually spent:</span>
        <div className="segmented" role="group" aria-label="Show average spending">
          {[[0, 'Off'], [3, '3 months'], [6, '6 months'], [12, '12 months']].map(([n, text]) => (
            <button key={n} type="button" aria-pressed={avgPeriod === n} className={avgPeriod === n ? 'on' : ''} onClick={() => chooseAverage(n)}>{text}</button>
          ))}
        </div>
        {avgPeriod > 0 && (
          <span className="muted small">
            {!history ? 'Loading…' : history.empty ? 'No transactions yet: import a statement first.' : <>
              Monthly average over {periodLabel(avgMonths)}
              {!history.complete.length ? ' (this month so far; no full month yet)' : avgMonths.length < avgPeriod ? ` (only ${avgMonths.length} full month${avgMonths.length === 1 ? '' : 's'} of data)` : ''}.
            </>}
          </span>
        )}
      </div>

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
              <span className="group-total">
                {avg && <span className="muted small">averaged {money(groupAverage(items))} · </span>}
                <strong>{money(items.reduce((s, it) => s + amountOf(it), 0))}</strong>
              </span>
            </div>
            <ul className="budget-items">
              {items.map((it) => (
                <li key={it.id}>
                  <TextField className="b-name" value={it.name} placeholder="Line name" aria-label="Line name" onSave={(name) => update(it.id, { name })} />
                  <CategorySelect className="b-cat" categories={categories} value={it.category_id} emptyLabel="No category" aria-label="Category"
                    onChange={(category_id) => update(it.id, { category_id })} />
                  <TextField className="b-amount num" value={String(Number(it.amount))} inputMode="decimal" aria-label="Monthly amount"
                    onSave={(v) => update(it.id, { amount: parseAmount(v) ?? 0 })}
                    onDraft={(v) => setDrafts((d) => ({ ...d, [it.id]: parseAmount(v) ?? 0 }))} />
                  <button className="icon-btn" aria-label={`Delete ${it.name || 'line'}`} onClick={() => remove(it.id)}>✕</button>
                  {avg && <LineAverage item={it} kind={kindOf(it)} average={it.category_id ? avg.byCategory.get(it.category_id) || 0 : null}
                    shared={linesPerCategory.get(it.category_id) || 0} onUse={(amount) => update(it.id, { amount })} />}
                </li>
              ))}
            </ul>
            <button className="link" onClick={() => add(group)}>+ Add line</button>
          </section>
        ))}
      </div>

      {groups.length > 0 && <BudgetChart groups={groups} amountOf={amountOf} kindOf={kindOf} income={income} />}

      {filling && (
        <FillFromSpending categories={categories} categoriesById={categoriesById} budgetItems={budgetItems} userId={userId}
          onClose={() => setFilling(false)}
          onAdded={async (n) => { await reload(); setFilling(false); setDone(`Added ${n} budget line${n === 1 ? '' : 's'} from your spending. Adjust any amount by typing over it.`); }} />
      )}
    </>
  );
}

const periodLabel = (months) => (months.length > 1 ? `${monthLabel(months.at(-1), true)} – ${monthLabel(months[0], true)}` : months[0] ? monthLabel(months[0]) : '');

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
    loadMonthlyHistory(categoriesById).then(setData).catch((e) => setError(e.message));
  }, [categoriesById]);

  const months = useMemo(() => monthsFor(data, period), [data, period]);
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
  const label = periodLabel(months);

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

/** Under a budget line: what its category actually averaged, how that compares, and a button to use it. */
function LineAverage({ item, kind, average, shared, onUse }) {
  if (average === null) return <div className="b-avg muted small">Link a category to see what you actually spend.</div>;
  const planned = Number(item.amount);
  const diff = round2(average - planned);
  const use = Math.round(average);
  let compare = null;
  if (Math.abs(diff) >= 1) {
    if (kind === 'expense') compare = diff > 0 ? <span className="b-over">▲ {money(diff)} more than planned</span> : <span>{money(-diff)} less than planned</span>;
    else if (kind === 'income') compare = <span>{money(Math.abs(diff))} {diff > 0 ? 'more' : 'less'} than planned</span>;
    else compare = <span>{money(Math.abs(diff))} {diff > 0 ? 'more' : 'less'} than planned</span>;
  }
  return (
    <div className="b-avg small">
      <span>Averaged <strong>{money(average)}</strong>/mo</span>
      {shared > 1 && <span className="muted"> (whole category, on {shared} lines)</span>}
      {compare && <> · {compare}</>}
      {use !== Math.round(planned) && (
        <> · <button className="link" onClick={() => onUse(use)} aria-label={`Set ${item.name || 'this line'} to ${money0(use)}`}>Use {money0(use)}</button></>
      )}
    </div>
  );
}

const SLOTS = 8;

/**
 * Where the planned money goes: spending and investing per group, plus what's left over
 * from planned income. More than eight parts fold the smallest into "Other".
 */
function BudgetChart({ groups, amountOf, kindOf, income }) {
  const parts = groups.map(([name, items], i) => ({
    name, slot: i, value: round2(items.filter((it) => kindOf(it) !== 'income').reduce((t, it) => t + amountOf(it), 0)),
  })).filter((g) => g.value > 0);
  const spent = parts.reduce((t, g) => t + g.value, 0);
  const left = round2(income - spent);
  // Colours follow the group (its place in the budget), never its size.
  let shown = parts;
  if (parts.length > SLOTS - (left > 0 ? 1 : 0)) {
    const keep = SLOTS - 1 - (left > 0 ? 1 : 0);
    const big = [...parts].sort((a, b) => b.value - a.value).slice(0, keep);
    shown = parts.filter((g) => big.includes(g));
    shown.push({ name: 'Other', other: true, value: round2(parts.filter((g) => !big.includes(g)).reduce((t, g) => t + g.value, 0)) });
  }
  // A group keeps its colour while others change, unless there are more groups than colours.
  const bySlot = shown.every((g) => g.other || g.slot < SLOTS);
  const slices = shown.map((g, i) => ({ name: g.name, value: g.value, color: g.other ? 'var(--neutral-fill)' : `var(--series-${(bySlot ? g.slot : i) + 1})` }));
  if (left > 0) slices.push({ name: 'Left over', value: left, color: 'var(--meter-track)' });
  if (!slices.length) return null;
  return (
    <section className="card budget-chart">
      <h2>Where the money goes</h2>
      <p className="muted small">
        {income > 0 ? <>Your planned spending and investing by group, out of {money(income)} planned income.</> : <>Your planned spending and investing by group. Add an income line to see what's left over.</>}
        {left < 0 && <> You've planned <strong>{money(-left)}</strong> more than your income.</>}
        {' '}Changes as you type.
      </p>
      <DonutChart slices={slices} label="Planned budget by group" centre={{ label: income > 0 ? 'Planned income' : 'Planned', value: income > 0 ? income : spent }} />
    </section>
  );
}

function TextField({ value, onSave, onDraft, ...rest }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input {...rest} value={text} onChange={(e) => { setText(e.target.value); onDraft?.(e.target.value); }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={() => { if (text !== value) onSave(text.trim()); }} />
  );
}

function GroupName({ value, onSave }) {
  return <TextField className="group-name" value={value} placeholder="Other" aria-label="Group name" onSave={(v) => v && onSave(v)} />;
}
