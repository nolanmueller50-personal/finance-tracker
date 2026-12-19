import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { readStatementFile } from '../lib/importers/readFile.js';
import { analyzeWorkbook, checkAgainstSheet, guessBudgetCategory, guessTrackerType } from '../lib/importers/tracker.js';
import { getTrackerFile, sendToImport, setTrackerFile, tracker } from '../lib/importers/handoff.js';
import { balanceForAccount } from '../lib/balances.js';
import { ACCOUNT_TYPES, findCategory, netWorth } from '../lib/finance.js';
import { formatDate, todayISO } from '../lib/dates.js';
import { money, money0 } from '../lib/money.js';
import { check, inChunks, supabase } from '../lib/supabase.js';
import { CategorySelect, Notice } from '../components/ui.jsx';

const TEXT_FIELD_LABEL = { income_note: 'Income note', notes: 'Notes', goals: 'Goals' };

/**
 * The account each balance row most likely is, among the ones you have: first every row
 * with the same name (open or closed), then an open row may take the only open account
 * of its type. Sets row.to (an account id or 'new').
 */
function assignTargets(rows, accounts) {
  const taken = new Set();
  for (const r of rows) {
    r.to = 'new';
    if (!r.asAccount) continue;
    const same = accounts.find((a) => !taken.has(a.id) && a.name.toLowerCase() === r.name.toLowerCase());
    if (same) { r.to = same.id; taken.add(same.id); }
  }
  for (const r of rows) {
    if (!r.asAccount || r.archived || r.to !== 'new' || !['checking', 'savings', 'credit_card'].includes(r.type)) continue;
    const ofType = accounts.filter((a) => !a.archived && !taken.has(a.id) && a.type === r.type);
    if (ofType.length === 1) { r.to = ofType[0].id; taken.add(ofType[0].id); }
  }
}

/** Build the editable choices from what was found in the workbook. */
function initialChoices(found, accounts, budgetItems, categories) {
  const history = found.history;
  const rows = history ? [...history.rows, ...history.earlier]
    .filter((r) => r.kind !== 'text')
    .map((r, i) => {
      const asAccount = r.kind === 'account';
      const name = r.name || r.label;
      const listed = found.accountList?.get(name.toLowerCase()); // the workbook's own accounts sheet, if it has one
      const type = listed?.type || r.type || guessTrackerType(r.label);
      const archived = listed ? listed.archived : Boolean(r.archived);
      return { key: i, label: r.label, name, type, asAccount, include: asAccount && r.include, kind: r.kind, archived, fromTotal: r.fromTotal, children: r.children, values: r.values };
    }) : [];
  assignTargets(rows, accounts);
  const texts = history ? history.rows.filter((r) => r.kind === 'text' && r.field).map((r, i) => ({ key: i, label: r.label, field: r.field, include: true, texts: r.texts })) : [];
  const existing = new Set(budgetItems.map((b) => b.name.trim().toLowerCase()));
  const lines = (found.budget?.lines || []).map((l, i) => ({
    ...l, key: i, include: !existing.has(l.name.toLowerCase()), already: existing.has(l.name.toLowerCase()),
    category_id: (l.category && findCategory(l.category, categories))?.id || guessBudgetCategory(l.name, l.group, categories)?.id || null,
  }));
  return { rows, texts, lines, goal: history?.goal ?? null, useGoal: Boolean(history?.goal) };
}

export function TrackerImport() {
  const { accounts, budgetItems, categories, userId, reload } = useData();
  const [file, setFile] = useState(() => getTrackerFile());
  const [found, setFound] = useState(null);
  const [choices, setChoices] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!file) return undefined;
    let stop = false;
    (async () => {
      try {
        const read = await readStatementFile(file);
        if (read.kind !== 'table') throw new Error('Choose an Excel workbook (.xlsx).');
        const analysis = analyzeWorkbook(read.sheets.filter((s) => s.rows.length), todayISO());
        if (stop) return;
        if (!analysis.history && !analysis.budget && !analysis.transactions) {
          throw new Error('No balance history, budget or transactions were found in this file.');
        }
        setFound(analysis);
      } catch (err) {
        if (!stop) setError(err.message);
      }
    })();
    return () => { stop = true; };
  }, [file]);

  // The editable choices start from what was found (worked out once, when the workbook is read).
  if (found && !choices) setChoices(initialChoices(found, accounts, budgetItems, categories));

  function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setTrackerFile(f);
    setFile(f); setFound(null); setChoices(null); setError(''); setResult(null);
  }

  function importTransactions() {
    sendToImport(file, true);
    window.location.hash = 'import';
  }

  const set = (list, key, changes) => setChoices({ ...choices, [list]: choices[list].map((x) => (x.key === key ? { ...x, ...changes } : x)) });

  const chosen = useMemo(() => (choices ? choices.rows.filter((r) => r.include) : []), [choices]);
  const dates = found?.history?.dates || [];
  const checks = useMemo(() => {
    if (!found?.history || !chosen.length) return [];
    const accts = chosen.map((r) => ({ id: String(r.key), type: r.type, values: r.values }));
    const nwOf = (j) => netWorth(new Map(accts.filter((a) => a.values[j] !== null).map((a) => [a.id, balanceForAccount(a.values[j], a.type)])), accts);
    return checkAgainstSheet(found.history, accts, nwOf);
  }, [found, chosen]);

  async function doImport() {
    setBusy(true);
    setError('');
    const made = { accounts: [], snapshots: [], balances: [], budget: [] };
    try {
      // 1. Accounts
      const accountFor = new Map();
      for (const r of chosen) {
        if (r.to !== 'new') { accountFor.set(r.key, r.to); continue; }
        const a = check(await supabase.from('accounts').insert({ user_id: userId, name: r.name.trim() || r.label, type: r.type, archived: r.archived }).select().single());
        made.accounts.push(a.id);
        accountFor.set(r.key, a.id);
      }

      // 2. One balance update per date that has any balance (dates you already have get the balances added).
      const texts = choices.texts.filter((t) => t.include);
      const existing = new Map((check(await supabase.from('net_worth_snapshots').select('id, date')) || []).map((s) => [s.date, s.id]));
      const balances = [];
      for (let j = 0; j < dates.length; j++) {
        const here = chosen.filter((r) => r.values[j] !== null);
        if (!here.length) continue;
        let id = existing.get(dates[j]);
        if (!id) {
          const row = { user_id: userId, date: dates[j] };
          for (const t of texts) row[t.field] = [row[t.field], t.texts[j]].filter(Boolean).join('\n');
          id = check(await supabase.from('net_worth_snapshots').insert(row).select('id').single()).id;
          made.snapshots.push(id);
        }
        for (const r of here) balances.push({ user_id: userId, snapshot_id: id, account_id: accountFor.get(r.key), balance: balanceForAccount(r.values[j], r.type) });
      }
      // Balances already in updates you had: remember them, so Undo can put them back.
      const touched = balances.filter((b) => !made.snapshots.includes(b.snapshot_id) && !made.accounts.includes(b.account_id));
      const before = new Map();
      if (touched.length) {
        const ids = [...new Set(touched.map((b) => b.snapshot_id))];
        for (const b of check(await supabase.from('snapshot_balances').select('snapshot_id, account_id, balance').in('snapshot_id', ids)) || []) {
          before.set(`${b.snapshot_id}|${b.account_id}`, b.balance);
        }
      }
      made.balances = touched.map((b) => ({ snapshot_id: b.snapshot_id, account_id: b.account_id, previous: before.get(`${b.snapshot_id}|${b.account_id}`) ?? null }));
      await inChunks(balances, 500, async (chunk) => check(await supabase.from('snapshot_balances').upsert(chunk, { onConflict: 'snapshot_id,account_id' })));

      // 3. Retirement goal
      if (choices.useGoal && choices.goal) {
        check(await supabase.from('settings').upsert({ user_id: userId, retirement_goal: choices.goal }, { onConflict: 'user_id' }));
      }

      // 4. Budget lines, after any you already have.
      const lines = choices.lines.filter((l) => l.include);
      if (lines.length) {
        const start = budgetItems.length;
        const inserted = check(await supabase.from('budget_items').insert(lines.map((l, i) => ({
          user_id: userId, group_name: l.group, name: l.name, amount: l.amount, category_id: l.category_id, sort_order: start + i,
        }))).select('id'));
        made.budget = inserted.map((b) => b.id);
      }

      setResult({
        made,
        accounts: made.accounts.length,
        updates: new Set(balances.map((b) => b.snapshot_id)).size,
        budget: made.budget.length,
      });
      await reload();
    } catch (err) {
      setError(`${err.message} Anything already added can be removed with Undo below.`);
      setResult({ made, failed: true });
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!window.confirm('Remove the accounts, balance updates and budget lines this import added?')) return;
    setBusy(true);
    try {
      const { made } = result;
      if (made.budget.length) check(await supabase.from('budget_items').delete().in('id', made.budget));
      const restore = made.balances.filter((b) => b.previous !== null).map((b) => ({ user_id: userId, snapshot_id: b.snapshot_id, account_id: b.account_id, balance: b.previous }));
      if (restore.length) check(await supabase.from('snapshot_balances').upsert(restore, { onConflict: 'snapshot_id,account_id' }));
      for (const b of made.balances.filter((x) => x.previous === null)) {
        check(await supabase.from('snapshot_balances').delete().eq('snapshot_id', b.snapshot_id).eq('account_id', b.account_id));
      }
      if (made.snapshots.length) check(await supabase.from('net_worth_snapshots').delete().in('id', made.snapshots));
      if (made.accounts.length) check(await supabase.from('accounts').delete().in('id', made.accounts));
      setResult(null);
      setError('');
      await reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const shown = choices?.rows.filter((r) => r.kind === 'account') || [];
  const hiddenRows = choices?.rows.filter((r) => r.kind !== 'account') || [];
  const latestIndex = (values) => values.reduce((best, v, j) => (v !== null && (best < 0 || dates[j] > dates[best]) ? j : best), -1);
  const count = (values) => values.filter((v) => v !== null).length;
  const tx = found?.transactions;

  return (
    <>
      <div className="page-head"><h1>Import a spreadsheet tracker</h1></div>

      <section className="card">
        <p>
          Kept your finances in Excel? Bring in the whole workbook: <strong>balance history</strong> (a row per account and a column per date, or the other way round)
          becomes your net worth history, a <strong>budget list</strong> becomes your budget, and a <strong>transactions sheet</strong> goes through the normal import.
        </p>
        <p className="muted small">Nothing is saved until you click Import. Every guess below can be changed.</p>
        <label>Workbook (.xlsx)
          <input type="file" accept=".xlsx,.xlsm" disabled={busy} onChange={pick} />
        </label>
        {file && !found && !error && <p className="muted">Reading {file.name}…</p>}
      </section>

      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>

      {result && !result.failed && (
        <Notice kind="success">
          Imported {result.accounts} new account{result.accounts === 1 ? '' : 's'}, {result.updates} balance update{result.updates === 1 ? '' : 's'}
          {result.budget > 0 && ` and ${result.budget} budget line${result.budget === 1 ? '' : 's'}`}.{' '}
          <a href="#networth">See net worth →</a>{result.budget > 0 && <> · <a href="#budget">See budget →</a></>}
          {' '}<button className="link" disabled={busy} onClick={undo}>Undo</button>
        </Notice>
      )}
      {result?.failed && <button disabled={busy} onClick={undo}>Undo what was added</button>}

      {found && choices && !result && (
        <>
          <section className="card">
            <h2>Found in {file.name}</h2>
            <ul className="found-list">
              <li>{tx ? `✓ ${tx.count} transactions (sheet "${tx.sheetName}")` : '– No transactions sheet'}</li>
              <li>{found.history ? `✓ Balances for ${shown.length} accounts on ${dates.length} dates (sheet "${found.history.sheetName}")` : '– No balance history'}</li>
              <li>{found.budget ? `✓ ${found.budget.lines.length} budget lines (sheet "${found.budget.sheetName}")` : '– No budget list'}</li>
            </ul>
          </section>

          {tx && (
            <section className="card">
              <h2>1. Transactions</h2>
              {tracker.transactionsDone ? (
                <p>{tracker.transactionsDone === 'skipped' ? 'Skipped. You can import them later from the Import page.' : '✓ Transactions imported. Now check the balances and budget below.'}</p>
              ) : (
                <>
                  <p>Do these first, so your categories exist when the budget is linked to them. They go through the normal import screen, where you check the columns and categories, then come back here.</p>
                  <div className="form-actions">
                    <button className="primary" onClick={importTransactions}>Import the {tx.count} transactions →</button>
                    <button className="link" onClick={() => { tracker.transactionsDone = 'skipped'; setChoices({ ...choices }); }}>Skip</button>
                  </div>
                </>
              )}
            </section>
          )}

          {found.history && (
            <section className="card">
              <h2>{tx ? '2.' : '1.'} Net worth history</h2>
              <p className="muted small">
                Each row becomes an account. Rows that add up the rows above them, and worked-out rows like net worth or percentages, are left out
                because the app adds them up itself. Debts and mortgages are stored as the amount owed.
              </p>
              <ul className="plain-list tracker-rows">
                {shown.map((r) => {
                  const latest = latestIndex(r.values);
                  return (
                    <li key={r.key}>
                      <label className="check">
                        <input type="checkbox" checked={r.include} onChange={(e) => set('rows', r.key, { include: e.target.checked })} />
                        <strong>{r.label}</strong>
                      </label>
                      <span className="match-controls">
                        <select aria-label={`Account for ${r.label}`} value={r.to} disabled={!r.include} onChange={(e) => set('rows', r.key, { to: e.target.value })}>
                          <option value="new">New account</option>
                          {accounts.filter((a) => !a.archived || a.id === r.to).map((a) => <option key={a.id} value={a.id}>{a.name}{a.archived ? ' (closed)' : ''}</option>)}
                        </select>
                        {r.to === 'new' && (
                          <>
                            <input aria-label={`Name for ${r.label}`} value={r.name} disabled={!r.include} onChange={(e) => set('rows', r.key, { name: e.target.value })} />
                            <select aria-label={`Type for ${r.label}`} value={r.type} disabled={!r.include} onChange={(e) => set('rows', r.key, { type: e.target.value })}>
                              {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                            </select>
                          </>
                        )}
                      </span>
                      <span className="muted small row-note">
                        {count(r.values)} date{count(r.values) === 1 ? '' : 's'}
                        {latest >= 0 && `, ${money0(r.values[latest])} on ${formatDate(dates[latest])}`}
                        {r.fromTotal && `. The part of "${r.fromTotal}" not in the rows above it (older columns).`}
                        {r.archived && ' Added as a closed account.'}
                      </span>
                    </li>
                  );
                })}
              </ul>

              {hiddenRows.length > 0 && (
                <details className="left-out">
                  <summary>{hiddenRows.length} rows left out (totals and worked-out rows)</summary>
                  <ul className="plain-list">
                    {hiddenRows.map((r) => (
                      <li key={r.key}>
                        <label className="check">
                          <input type="checkbox" checked={r.include} onChange={(e) => set('rows', r.key, { include: e.target.checked })} />
                          {r.label}
                        </label>
                        <span className="muted small">
                          {r.kind === 'total' ? `total of ${r.children?.join(', ')}` : r.kind === 'goal' ? 'a goal' : 'worked out from other rows'}
                          {r.include && ' — will be imported as an account'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {choices.texts.length > 0 && (
                <fieldset className="text-rows">
                  <legend>Notes on each date</legend>
                  {choices.texts.map((t) => (
                    <label key={t.key} className="check">
                      <input type="checkbox" checked={t.include} onChange={(e) => set('texts', t.key, { include: e.target.checked })} />
                      "{t.label}" → {TEXT_FIELD_LABEL[t.field]}
                    </label>
                  ))}
                </fieldset>
              )}

              {choices.goal > 0 && (
                <label className="check">
                  <input type="checkbox" checked={choices.useGoal} onChange={(e) => setChoices({ ...choices, useGoal: e.target.checked })} />
                  Set your retirement goal to {money0(choices.goal)}
                </label>
              )}

              {checks.map((c) => (
                <p key={c.label} className={c.matched === c.checked ? 'check-ok' : 'check-warn'}>
                  {c.matched === c.checked
                    ? `✓ Matches your sheet's "${c.label}" on all ${c.checked} dates.`
                    : `Your sheet's "${c.label}" matches on ${c.matched} of ${c.checked} dates. Different on ${c.mismatches.slice(0, 3).map((m) => `${formatDate(m.date)} (sheet ${money0(m.sheet)}, here ${money0(m.ours)})`).join(', ')}${c.mismatches.length > 3 ? '…' : ''}. Check the rows ticked above and their types.`}
                </p>
              ))}
            </section>
          )}

          {found.budget && (
            <section className="card">
              <h2>{[tx, found.history].filter(Boolean).length + 1}. Budget</h2>
              <p className="muted small">Each line is linked to a category so the budget page can compare it with what you spend. Change any that are wrong, or leave them blank and link them later.</p>
              <ul className="plain-list budget-lines">
                {choices.lines.map((l) => (
                  <li key={l.key}>
                    <label className="check">
                      <input type="checkbox" checked={l.include} onChange={(e) => set('lines', l.key, { include: e.target.checked })} />
                      <span>{l.name} <span className="muted small">· {l.group}{l.already && ' · already in your budget'}</span></span>
                    </label>
                    <span className="match-controls">
                      <span className="num">{money(l.amount)}</span>
                      <CategorySelect categories={categories} value={l.category_id} emptyLabel="No category" aria-label={`Category for ${l.name}`}
                        onChange={(category_id) => set('lines', l.key, { category_id })} />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(found.history || found.budget) && (
            <div className="form-actions">
              <span className="muted small">
                {chosen.length} account{chosen.length === 1 ? '' : 's'}, {dates.filter((_, j) => chosen.some((r) => r.values[j] !== null)).length} dates
                {found.budget && `, ${choices.lines.filter((l) => l.include).length} budget lines`}
              </span>
              <span className="spacer" />
              <button className="primary" disabled={busy || (!chosen.length && !choices.lines.some((l) => l.include))} onClick={doImport}>
                {busy ? 'Importing…' : 'Import'}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
