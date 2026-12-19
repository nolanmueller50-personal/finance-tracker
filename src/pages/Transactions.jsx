import { useCallback, useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { addMonths, formatDate, monthEndExclusive, monthKey, monthLabel, todayISO } from '../lib/dates.js';
import { money, parseAmount, round2 } from '../lib/money.js';
import { loadTransactions, transactionDateRange } from '../lib/queries.js';
import { check, supabase } from '../lib/supabase.js';
import { Amount, CategorySelect, Empty, Modal, Notice } from '../components/ui.jsx';

export function Transactions({ params }) {
  const { categories, accounts, rememberCategory, refreshUncategorized, uncategorized, userId } = useData();
  const [filters, setFilters] = useState(() => ({
    month: params.get('month') || (params.get('filter') === 'uncategorized' ? 'all' : ''),
    accountId: params.get('account') || '',
    categoryId: params.get('filter') === 'uncategorized' ? 'none' : params.get('category') || '',
    search: '',
  }));
  const [months, setMonths] = useState([]);
  const [rows, setRows] = useState(null);
  const [notice, setNotice] = useState({ kind: '', text: '' });
  const [editing, setEditing] = useState(null); // transaction object, or {} for new

  // Month list from the first to the latest transaction (or this month).
  useEffect(() => {
    transactionDateRange().then(({ first, last }) => {
      const now = monthKey(todayISO());
      const end = last && monthKey(last) > now ? monthKey(last) : now;
      const list = [];
      for (let k = end; first && k >= monthKey(first); k = addMonths(k, -1)) list.push(k);
      if (!list.length) list.push(now);
      setMonths(list);
      setFilters((f) => (f.month ? f : { ...f, month: last ? monthKey(last) : now }));
    }).catch((e) => setNotice({ kind: 'error', text: e.message }));
  }, []);

  const [searchText, setSearchText] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, search: searchText })), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const load = useCallback(async () => {
    if (!filters.month) return;
    try {
      const all = filters.month === 'all';
      setRows(await loadTransactions({
        from: all ? null : `${filters.month}-01`,
        to: all ? null : monthEndExclusive(filters.month),
        accountId: filters.accountId || null,
        uncategorized: filters.categoryId === 'none',
        categoryId: filters.categoryId && filters.categoryId !== 'none' ? filters.categoryId : null,
        search: filters.search,
      }));
    } catch (e) {
      setNotice({ kind: 'error', text: e.message });
    }
  }, [filters]);
  useEffect(() => { load(); }, [load]);

  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);
  const patch = (id, changes) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...changes } : r)));

  async function saveField(t, changes) {
    try {
      check(await supabase.from('transactions').update(changes).eq('id', t.id));
      patch(t.id, changes);
      if ('category_id' in changes) refreshUncategorized();
      const next = { ...t, ...changes };
      if (next.category_id && ('category_id' in changes || 'payee' in changes)) {
        const { count, undo } = await rememberCategory(next);
        if (count > 0) {
          const name = categories.find((c) => c.id === next.category_id)?.name;
          setNotice({
            kind: 'success',
            text: (
              <>
                Also put {count} other transaction{count === 1 ? '' : 's'} from the same place in <strong>{name}</strong>. Future imports will be categorized the same way.{' '}
                <button className="link" onClick={async () => { await undo(); setNotice({ kind: 'info', text: `Undone: those ${count} are back to "needs category".` }); load(); }}>Undo</button>
              </>
            ),
          });
          load();
        }
      }
    } catch (e) {
      setNotice({ kind: 'error', text: e.message });
    }
  }

  const totals = useMemo(() => {
    const list = rows || [];
    return {
      in: round2(list.filter((r) => r.amount > 0).reduce((s, r) => s + Number(r.amount), 0)),
      out: round2(list.filter((r) => r.amount < 0).reduce((s, r) => s + Number(r.amount), 0)),
    };
  }, [rows]);

  return (
    <>
      <div className="page-head">
        <h1>Transactions</h1>
        <span className="head-actions">
          <a href="#duplicates" className="small">Find duplicates</a>
          <button className="primary" onClick={() => setEditing({})} disabled={!accounts.length}>+ Add transaction</button>
        </span>
      </div>

      <div className="filters">
        <select aria-label="Month" value={filters.month} onChange={(e) => setFilters({ ...filters, month: e.target.value })}>
          <option value="all">All dates</option>
          {months.map((k) => <option key={k} value={k}>{monthLabel(k)}</option>)}
        </select>
        <select aria-label="Account" value={filters.accountId} onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}>
          <option value="">All accounts</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <CategorySelect aria-label="Category" categories={categories} value={filters.categoryId} emptyLabel="All categories"
          onChange={(v) => setFilters({ ...filters, categoryId: v || '' })}>
        </CategorySelect>
        <label className="check">
          <input type="checkbox" checked={filters.categoryId === 'none'} onChange={(e) => setFilters({ ...filters, categoryId: e.target.checked ? 'none' : '' })} />
          Needs category only
        </label>
        <input type="search" placeholder="Search…" aria-label="Search" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
      </div>

      <Notice kind={notice.kind} onClose={() => setNotice({ kind: '', text: '' })}>{notice.text}</Notice>

      {uncategorized > 1 && (
        <Notice kind="warning">
          {uncategorized} transactions need a category. <a href="#categorize">Categorize them by store →</a> (one pick per store)
        </Notice>
      )}

      {!accounts.length && <Notice kind="info">Add an account in <a href="#settings">Settings</a> or <a href="#import">import a statement</a> to get started.</Notice>}

      {rows === null ? <div className="loading-screen">Loading…</div> : rows.length === 0 ? (
        <Empty>No transactions match these filters.</Empty>
      ) : (
        <>
          <div className="tx-summary muted small">
            {rows.length} transaction{rows.length === 1 ? '' : 's'} · in <strong>{money(totals.in)}</strong> · out <strong>{money(-totals.out)}</strong>
          </div>
          <ul className="tx-list">
            {rows.map((t) => (
              <li key={t.id} className={`tx ${t.category_id ? '' : 'needs'}`}>
                <div className="tx-date">{formatDate(t.date)}</div>
                <div className="tx-main">
                  <PayeeInput value={t.payee} placeholder="Add a short name" onSave={(payee) => saveField(t, { payee })} />
                  <div className="tx-desc" title={t.description}>
                    {t.description}{accounts.length > 1 && <span className="muted"> · {accountName.get(t.account_id)}</span>}
                    {t.note && <span className="muted"> · {t.note}</span>}
                  </div>
                </div>
                <CategorySelect className="tx-cat" aria-label="Category" categories={categories} value={t.category_id}
                  onChange={(category_id) => saveField(t, { category_id })} />
                <Amount className="tx-amount" value={t.amount} />
                <button className="icon-btn tx-edit" aria-label="Edit transaction" onClick={() => setEditing(t)}>✎</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && (
        <EditTransaction
          txn={editing} accounts={accounts} categories={categories} userId={userId}
          onClose={() => setEditing(null)}
          onSaved={async (saved, isNew) => {
            setEditing(null);
            if (saved?.category_id) await rememberCategory(saved);
            refreshUncategorized();
            setNotice({ kind: 'success', text: isNew ? 'Transaction added.' : saved ? 'Transaction saved.' : 'Transaction deleted.' });
            load();
          }}
        />
      )}
    </>
  );
}

function PayeeInput({ value, onSave, placeholder }) {
  const [text, setText] = useState(value || '');
  useEffect(() => setText(value || ''), [value]);
  return (
    <input className="tx-payee" value={text} placeholder={placeholder} aria-label="Short name"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={() => { if (text.trim() !== (value || '')) onSave(text.trim()); }} />
  );
}

function EditTransaction({ txn, accounts, categories, userId, onClose, onSaved }) {
  const isNew = !txn.id;
  const [form, setForm] = useState({
    date: txn.date || todayISO(),
    account_id: txn.account_id || accounts.find((a) => !a.archived)?.id || '',
    description: txn.description || '',
    payee: txn.payee || '',
    category_id: txn.category_id || null,
    direction: Number(txn.amount) > 0 ? 'in' : 'out',
    amount: txn.amount ? String(Math.abs(Number(txn.amount))) : '',
    note: txn.note || '',
  });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    const n = parseAmount(form.amount);
    if (n === null) return setError('Enter an amount.');
    const amount = form.direction === 'out' ? -Math.abs(n) : Math.abs(n);
    const row = {
      date: form.date, account_id: form.account_id, description: form.description.trim() || form.payee.trim(),
      payee: form.payee.trim(), category_id: form.category_id, amount, note: form.note.trim(),
    };
    try {
      if (isNew) {
        const saved = check(await supabase.from('transactions')
          .insert({ ...row, user_id: userId, fingerprint: `manual:${crypto.randomUUID()}` }).select().single());
        onSaved(saved, true);
      } else {
        const saved = check(await supabase.from('transactions').update(row).eq('id', txn.id).select().single());
        onSaved(saved, false);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove() {
    if (!window.confirm('Delete this transaction?')) return;
    try {
      check(await supabase.from('transactions').delete().eq('id', txn.id));
      onSaved(null, false);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal title={isNew ? 'Add transaction' : 'Edit transaction'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <div className="form-row">
          <label>Date<input type="date" required value={form.date} onChange={set('date')} /></label>
          <label>Account
            <select required value={form.account_id} onChange={set('account_id')}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </div>
        <div className="form-row">
          <label>Money
            <select value={form.direction} onChange={set('direction')}>
              <option value="out">Out (spent / paid)</option>
              <option value="in">In (received)</option>
            </select>
          </label>
          <label>Amount<input inputMode="decimal" required value={form.amount} onChange={set('amount')} placeholder="0.00" /></label>
        </div>
        <label>Short name<input value={form.payee} onChange={set('payee')} placeholder="e.g. Walmart" /></label>
        <label>Category<CategorySelect categories={categories} value={form.category_id} onChange={(v) => setForm({ ...form, category_id: v })} /></label>
        <label>Bank description<input value={form.description} onChange={set('description')} /></label>
        <label>Note<input value={form.note} onChange={set('note')} /></label>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions">
          {!isNew && <button type="button" className="danger" onClick={remove}>Delete</button>}
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}
