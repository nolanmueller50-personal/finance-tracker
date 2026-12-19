import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { ACCOUNT_TYPES, CATEGORY_KINDS, accountGroup } from '../lib/finance.js';
import { matchRule } from '../lib/rules.js';
import { starterMatch } from '../lib/starterRules.js';
import { money, parseAmount } from '../lib/money.js';
import { formatDate, todayISO } from '../lib/dates.js';
import { loadSnapshots, loadTransactions } from '../lib/queries.js';
import { check, fetchAll, supabase } from '../lib/supabase.js';
import { CategorySelect, Modal, Notice } from '../components/ui.jsx';
import { InstallApp } from '../components/InstallApp.jsx';

export function Settings() {
  const { accounts, categories, rules, settings, userId, reload, refreshUncategorized, session } = useData();
  const [notice, setNotice] = useState({ kind: '', text: '' });
  const [closing, setClosing] = useState(null);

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
        <p className="muted small">
          Every account you want in your net worth: bank accounts, retirement, HSA, property, loans and mortgages.
          When you close one, its history stays and you can say where the money went.
        </p>
        <ul className="settings-list">
          {accounts.map((a) => (
            <li key={a.id} className={a.archived ? 'dim' : ''}>
              <Field value={a.name} aria-label="Account name" onSave={(name) => run(async () => check(await q('accounts').update({ name }).eq('id', a.id)))} />
              <select aria-label="Account type" value={a.type} onChange={(e) => run(async () => check(await q('accounts').update({ type: e.target.value }).eq('id', a.id)))}>
                {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              {a.archived
                ? <button className="small-btn" onClick={() => run(async () => check(await q('accounts').update({ archived: false }).eq('id', a.id)), `${a.name} reopened.`)}>Reopen</button>
                : <button className="small-btn" onClick={() => setClosing(a)}>Close…</button>}
              <button className="icon-btn" aria-label={`Delete ${a.name}`} onClick={() => {
                if (window.confirm(`Delete "${a.name}"? This also deletes all of its transactions and balance history. To keep the history, use "Close…" instead.`)) {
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
        <ul className="settings-list cats">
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

      <RulesSection rules={rules} categories={categories} run={run} q={q} setNotice={setNotice} onApplied={refreshUncategorized} />

      <section className="card">
        <h2>Retirement goal</h2>
        <p className="muted small">Used for "% to retirement goal" on the Net worth page.</p>
        <Field value={String(Number(settings?.retirement_goal || 0))} inputMode="decimal" aria-label="Retirement goal"
          onSave={(v) => run(async () => check(await q('settings').update({ retirement_goal: parseAmount(v) ?? 0 }).eq('user_id', userId)), 'Goal saved.')} />
      </section>

      {closing && (
        <CloseAccount account={closing} accounts={accounts} userId={userId} onClose={() => setClosing(null)}
          onDone={async (text) => { setClosing(null); await reload(); setNotice({ kind: 'success', text }); }} />
      )}

      <ExportData />

      <section className="card">
        <h2>Phone app</h2>
        <p className="small">Put the tracker on your home screen and it opens full screen, like an app. Nothing to download from an app store.</p>
        <InstallApp />
        {localStorage.getItem('setupHidden') === '1' && (
          <button className="link small" onClick={() => { localStorage.removeItem('setupHidden'); setNotice({ kind: 'success', text: 'The Getting started checklist is back on the Dashboard.' }); }}>
            Show the Getting started checklist again
          </button>
        )}
      </section>

      <section className="card">
        <h2>Your login</h2>
        <p>Signed in as <strong>{session.user.email}</strong>. Your data is private to this login.</p>
        <button onClick={() => supabase.auth.signOut()}>Sign out</button>
      </section>
    </>
  );
}

/** Download everything as an Excel workbook laid out like the original tracker (opens in Google Sheets too). */
function ExportData() {
  const { accounts, categories, budgetItems, settings } = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [last, setLast] = useState(() => localStorage.getItem('lastExport') || '');

  async function download() {
    setBusy(true);
    setError('');
    try {
      const [snapshots, transactions, { downloadWorkbook }] = await Promise.all([
        loadSnapshots(), loadTransactions(), import('../lib/exportWorkbook.js'),
      ]);
      const today = todayISO();
      await downloadWorkbook({ accounts, categories, budgetItems, settings, snapshots, transactions }, `Finance tracker ${today}.xlsx`);
      localStorage.setItem('lastExport', today);
      setLast(today);
    } catch (e) {
      setError(`Couldn't make the file: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card export-card">
      <h2>Download your data</h2>
      <p className="small">
        One Excel file laid out like the original tracker: <strong>General tracking</strong> (balances by date with totals and net worth),
        {' '}<strong>Transaction tracking</strong> (every transaction plus the month-by-category grid), <strong>Budget</strong> and <strong>Accounts</strong>.
        Totals are formulas, so the file keeps working if you add to it.
      </p>
      <button className="primary" onClick={download} disabled={busy}>{busy ? 'Making the file…' : 'Download as Excel (.xlsx)'}</button>
      {last && <span className="muted small export-last">Last downloaded {formatDate(last)}</span>}
      <Notice kind="error">{error}</Notice>
      <details className="small">
        <summary>Open it in Google Sheets</summary>
        <ol>
          <li>Go to <a href="https://drive.google.com" target="_blank" rel="noreferrer">drive.google.com</a> and click <strong>New → File upload</strong>, then pick the downloaded file.</li>
          <li>Open it and choose <strong>File → Save as Google Sheets</strong>.</li>
        </ol>
        <p>Or in a Google Sheet: <strong>File → Import → Upload</strong>. Either way, the file can also be imported back here later (Import → Import a spreadsheet tracker), for example to move to a new login.</p>
      </details>
    </section>
  );
}

/**
 * Close an account: record its final balance as moved into another account on the
 * closing date (so net worth doesn't jump), and hide it from future balance updates.
 */
function CloseAccount({ account, accounts, userId, onClose, onDone }) {
  const [snapshots, setSnapshots] = useState(null);
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isDebt = ['debt', 'mortgage'].includes(accountGroup(account.type));
  const others = accounts.filter((a) => !a.archived && a.id !== account.id && !['debt', 'mortgage'].includes(accountGroup(a.type)));

  useEffect(() => {
    loadSnapshots().then((snaps) => {
      setSnapshots(snaps);
      const last = snaps.at(-1);
      if (last?.balances.has(account.id)) setAmount(String(last.balances.get(account.id)));
    }).catch((e) => setError(e.message));
  }, [account.id]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const moved = parseAmount(amount) || 0;
      const dest = accounts.find((a) => a.id === moveTo);
      const note = `Closed ${account.name}${dest && moved ? `; moved ${money(moved)} to ${dest.name}` : ''}.`;
      if (snapshots.length) {
        // Record the move in a balance update on the closing date: start from that
        // date's update if there is one, otherwise copy the latest earlier one.
        const existing = snapshots.find((s) => s.date === date);
        const base = existing || [...snapshots].reverse().find((s) => s.date <= date) || snapshots.at(-1);
        const balances = new Map([...base.balances].filter(([id]) => id === account.id || accounts.some((a) => a.id === id && !a.archived)));
        balances.set(account.id, 0);
        if (dest && moved) balances.set(dest.id, Math.round(((balances.get(dest.id) || 0) + moved) * 100) / 100);
        const snap = existing
          ? check(await supabase.from('net_worth_snapshots').update({ notes: [existing.notes, note].filter(Boolean).join(' ') }).eq('id', existing.id).select().single())
          : check(await supabase.from('net_worth_snapshots').insert({ user_id: userId, date, notes: note }).select().single());
        check(await supabase.from('snapshot_balances').upsert(
          [...balances].map(([account_id, balance]) => ({ user_id: userId, snapshot_id: snap.id, account_id, balance })),
          { onConflict: 'snapshot_id,account_id' },
        ));
      }
      check(await supabase.from('accounts').update({ archived: true }).eq('id', account.id));
      onDone(`${note} Its history is kept on the Net worth page.`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Close ${account.name}`} onClose={onClose}>
      {!snapshots ? <div className="loading-screen">Loading…</div> : (
        <form className="form" onSubmit={save}>
          <p className="small">
            The account's past balances stay in your history, and it stops appearing when you update balances.
            {snapshots.length > 0 && ' A balance update is saved on the closing date with this account at $0'}
            {snapshots.length > 0 && !isDebt && ' and the money added to the account it went to, so your net worth stays the same.'}
            {snapshots.length > 0 && isDebt && '.'}
          </p>
          <div className="form-row">
            <label>Closing date<input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
            {!isDebt && <label>Final balance<input inputMode="decimal" value={amount} placeholder="0.00" onChange={(e) => setAmount(e.target.value)} /></label>}
          </div>
          {!isDebt && (
            <label>Money moved to
              <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                <option value="">Nowhere I track (spent or cashed out)</option>
                {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
          )}
          {!isDebt && moveTo && (
            <p className="muted small">
              When the deposit shows up in an imported statement, give it the category "Reduction of Savings" (if the money came out of
              savings or investments) or "Transfer", so it isn't counted as income.
            </p>
          )}
          <Notice kind="error">{error}</Notice>
          <div className="form-actions">
            <span className="spacer" />
            <button type="button" onClick={onClose}>Cancel</button>
            <button className="primary" disabled={busy}>Close account</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function RulesSection({ rules, categories, run, q, setNotice, onApplied }) {
  const [filter, setFilter] = useState('');
  const names = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const shown = rules.filter((r) => !filter || r.pattern.includes(filter.toUpperCase()) || r.payee.toLowerCase().includes(filter.toLowerCase()) || (names.get(r.category_id) || '').toLowerCase().includes(filter.toLowerCase()));

  async function applyToUncategorized() {
    try {
      const open = await fetchAll(() => supabase.from('transactions').select('id, description, payee').is('category_id', null).order('id'));
      // Group matches so each rule needs at most two update requests.
      const groups = new Map();
      for (const t of open) {
        const rule = matchRule(t.description, rules) || starterMatch(t.description, categories);
        if (!rule) continue;
        const key = `${rule.category_id}|${rule.payee}|${t.payee ? 'keep' : 'set'}`;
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
      onApplied();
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
        the transaction gets that short name and category. The longest matching text wins. Well-known stores (Kroger, Shell, Netflix…)
        and credit card payments are also recognised automatically when none of your rules match.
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
