import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { money, parseAmount, round2 } from '../lib/money.js';
import { check, supabase } from '../lib/supabase.js';
import { CategorySelect, Empty, Notice } from '../components/ui.jsx';

/** Monthly budget: line items in groups, each optionally linked to a category for budget-vs-actual. */
export function Budget() {
  const { budgetItems, categories, categoriesById, userId, reload } = useData();
  const [error, setError] = useState('');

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
        <button className="primary" onClick={() => {
          const name = window.prompt('Name of the new group (e.g. Home, Insurance, Subscriptions):');
          if (name?.trim()) add(name.trim());
        }}>+ Add group</button>
      </div>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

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

      {!groups.length && <Empty>No budget yet. Click "Add group" to start, e.g. a group called "Home" with Rent and Utilities.</Empty>}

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
    </>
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
