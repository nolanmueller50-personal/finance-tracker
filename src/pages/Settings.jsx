import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { ACCOUNT_TYPES, CATEGORY_KINDS } from '../lib/finance.js';
import { matchRule } from '../lib/rules.js';
import { parseAmount } from '../lib/money.js';
import { check, fetchAll, supabase } from '../lib/supabase.js';
import { CategorySelect, Notice } from '../components/ui.jsx';

export function Settings() {
  const { accounts, categories, rules, settings, userId, reload, session } = useData();
  const [notice, setNotice] = useState({ kind: '', text: '' });

  async function run(fn, success) {
    try {
      await fn();
      await reload();
      if (success) setNotice({ kind: 'success', text: success });
    } catch (e) {
      setNotice({ kind: 'error', text: /violates foreign key|duplicate key/.test(e.message) ? `That name is already used. (${e.message})` : e.message });
    }
  }
  const q = (table) => supabase.from(table);

  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <Notice kind={notice.kind} onClose={() => setNotice({ kind: '', text: '' })}>{notice.text}</Notice>

      <section className="card">
        <h2>Accounts</h2>
        <p className="muted small">Every account you want in your net worth: bank accounts, retirement, HSA, property, loans and mortgages.</p>
        <ul className="settings-list">
          {accounts.map((a) => (
            <li key={a.id} className={a.archived ? 'dim' : ''}>
              <Field value={a.name} aria-label="Account name" onSave={(name) => run(async () => check(await q('accounts').update({ name }).eq('id', a.id)))} />
              <select aria-label="Account type" value={a.type} onChange={(e) => run(async () => check(await q('accounts').update({ type: e.target.value }).eq('id', a.id)))}>
                {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              <label className="check small">
                <input type="checkbox" checked={a.archived} onChange={(e) => run(async () => check(await q('accounts').update({ archived: e.target.checked }).eq('id', a.id)))} /> Closed
              </label>
              <button className="icon-btn" aria-label={`Delete ${a.name}`} onClick={() => {
                if (window.confirm(`Delete "${a.name}"? This also deletes all of its transactions and balance history. To keep the history, tick "Closed" instead.`)) {
                  run(async () => check(await q('accounts').delete().eq('id', a.id)), 'Account deleted.');
                }
              }}>✕</button>
            </li>
          ))}
        </ul>
        <AddRow placeholder="New account name" options={ACCOUNT_TYPES} defaultOption="checking"
          onAdd={(name, type) => run(async () => check(await q('accounts').insert({ user_id: userId, name, type, sort_order: accounts.length })), 'Account added.')} />
      </section>

      <section className="card">
        <h2>Categories</h2>
        <p className="muted small">
          <strong>Income</strong> and <strong>Expense</strong> make up "Net money". <strong>Savings / investing</strong> counts what you moved into
          savings or investments (use it for money taken back out too: it subtracts). <strong>Not counted</strong> is for moving money between your own accounts.
        </p>
        <ul className="settings-list">
          {categories.map((c) => (
            <li key={c.id}>
              <Field value={c.name} aria-label="Category name" onSave={(name) => run(async () => check(await q('categories').update({ name }).eq('id', c.id)))} />
              <select aria-label="Counts as" value={c.kind} onChange={(e) => run(async () => check(await q('categories').update({ kind: e.target.value }).eq('id', c.id)))}>
                {CATEGORY_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
              <button className="icon-btn" aria-label={`Delete ${c.name}`} onClick={() => {
                if (window.confirm(`Delete "${c.name}"? Its transactions will go back to "needs category", and its rules are removed.`)) {
                  run(async () => check(await q('categories').delete().eq('id', c.id)), 'Category deleted.');
                }
              }}>✕</button>
            </li>
          ))}
        </ul>
        <AddRow placeholder="New category name" options={CATEGORY_KINDS} defaultOption="expense"
          onAdd={(name, kind) => run(async () => check(await q('categories').insert({ user_id: userId, name, kind, sort_order: categories.length })), 'Category added.')} />
      </section>

      <RulesSection rules={rules} categories={categories} run={run} q={q} setNotice={setNotice} />

      <section className="card">
        <h2>Retirement goal</h2>
        <p className="muted small">Used for "% to retirement goal" on the Net worth page.</p>
        <Field value={String(Number(settings?.retirement_goal || 0))} inputMode="decimal" aria-label="Retirement goal"
          onSave={(v) => run(async () => check(await q('settings').update({ retirement_goal: parseAmount(v) ?? 0 }).eq('user_id', userId)), 'Goal saved.')} />
      </section>

      <section className="card">
        <h2>Your login</h2>
        <p>Signed in as <strong>{session.user.email}</strong>. Your data is private to this login.</p>
        <button onClick={() => supabase.auth.signOut()}>Sign out</button>
      </section>
    </>
  );
}

function RulesSection({ rules, categories, run, q, setNotice }) {
  const [filter, setFilter] = useState('');
  const names = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const shown = rules.filter((r) => !filter || r.pattern.includes(filter.toUpperCase()) || r.payee.toLowerCase().includes(filter.toLowerCase()) || (names.get(r.category_id) || '').toLowerCase().includes(filter.toLowerCase()));

  async function applyToUncategorized() {
    try {
      const open = await fetchAll(() => supabase.from('transactions').select('id, description, payee').is('category_id', null).order('id'));
      // Group matches so each rule needs at most two update requests.
      const groups = new Map();
      for (const t of open) {
        const rule = matchRule(t.description, rules);
        if (!rule) continue;
        const key = `${rule.id}|${t.payee ? 'keep' : 'set'}`;
        if (!groups.has(key)) groups.set(key, { rule, setPayee: !t.payee, ids: [] });
        groups.get(key).ids.push(t.id);
      }
      let n = 0;
      for (const { rule, setPayee, ids } of groups.values()) {
        for (let i = 0; i < ids.length; i += 200) {
          check(await supabase.from('transactions').update({ category_id: rule.category_id, ...(setPayee ? { payee: rule.payee } : {}) }).in('id', ids.slice(i, i + 200)));
        }
        n += ids.length;
      }
      setNotice({ kind: 'success', text: `Categorized ${n} of ${open.length} uncategorized transaction${open.length === 1 ? '' : 's'}.` });
    } catch (e) {
      setNotice({ kind: 'error', text: e.message });
    }
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>Category rules ({rules.length})</h2>
        <button onClick={applyToUncategorized}>Apply to uncategorized</button>
      </div>
      <p className="muted small">
        Rules are learned automatically when you categorize a transaction. When a bank description contains the text on the left,
        the transaction gets that short name and category. The longest matching text wins.
      </p>
      {rules.length > 8 && <input type="search" placeholder="Filter rules…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter rules" />}
      <ul className="settings-list rules">
        {shown.map((r) => (
          <li key={r.id}>
            <Field value={r.pattern} aria-label="Description contains" onSave={(pattern) => pattern.length >= 3 && run(async () => check(await q('category_rules').update({ pattern: pattern.toUpperCase() }).eq('id', r.id)))} />
            <Field value={r.payee} placeholder="Short name" aria-label="Short name" onSave={(payee) => run(async () => check(await q('category_rules').update({ payee }).eq('id', r.id)))} />
            <CategorySelect categories={categories} value={r.category_id} allowEmpty={false} aria-label="Category"
              onChange={(category_id) => run(async () => check(await q('category_rules').update({ category_id }).eq('id', r.id)))} />
            <button className="icon-btn" aria-label={`Delete rule ${r.pattern}`} onClick={() => run(async () => check(await q('category_rules').delete().eq('id', r.id)))}>✕</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Field({ value, onSave, ...rest }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input {...rest} value={text} onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={() => { const v = text.trim(); if (v !== value && (v || rest.placeholder)) onSave(v); else setText(value); }} />
  );
}

function AddRow({ placeholder, options, defaultOption, onAdd }) {
  const [name, setName] = useState('');
  const [opt, setOpt] = useState(defaultOption);
  return (
    <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim(), opt); setName(''); } }}>
      <input placeholder={placeholder} value={name} onChange={(e) => setName(e.target.value)} aria-label={placeholder} />
      <select value={opt} onChange={(e) => setOpt(e.target.value)} aria-label="Type">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <button className="primary">Add</button>
    </form>
  );
}
