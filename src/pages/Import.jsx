import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { readStatementFile } from '../lib/importers/readFile.js';
import { findHeaderRow, guessFlip, guessMapping, headerSignature } from '../lib/importers/detect.js';
import { applyMapping } from '../lib/importers/normalize.js';
import { fingerprints } from '../lib/fingerprint.js';
import { DUPLICATE_DAYS, matchExisting, shiftDate } from '../lib/duplicates.js';
import { learnRules, matchRule } from '../lib/rules.js';
import { ACCOUNT_TYPES, CATEGORY_KINDS, findCategory, guessAccountType, guessKind } from '../lib/finance.js';
import { starterMatch } from '../lib/starterRules.js';
import { formatDate, monthKey, todayISO } from '../lib/dates.js';
import { money } from '../lib/money.js';
import { check, fetchAll, inChunks, supabase } from '../lib/supabase.js';
import { Amount, CategorySelect, Empty, Notice } from '../components/ui.jsx';
import { NewAccount } from '../components/NewAccount.jsx';
import { AddToNetWorth } from '../components/AddToNetWorth.jsx';
import { balanceForAccount, endingBalanceFromRows } from '../lib/balances.js';
import { analyzeWorkbook } from '../lib/importers/tracker.js';
import { setTrackerFile, takeImportFile, tracker } from '../lib/importers/handoff.js';

const PREVIEW_ROWS = 6;

/** "Joint Checking (...2291)" -> "Joint Checking" */
const cleanAccountName = (n) => n.replace(/\s*\(\.{0,3}\s*\d+\)\s*$/, '').trim() || n;

/** The account names in a multi-account file, from the mapped Account column. */
function accountNamesIn(source) {
  const col = source.mapping.account;
  if (col === undefined || col < 0) return [];
  const names = new Set();
  for (const r of source.dataRows) {
    const v = r?.[col];
    if (v !== null && v !== undefined && String(v).trim()) names.add(String(v).trim());
  }
  return [...names].sort();
}

/** Which of your accounts each name in the file goes to: { name: { to: accountId | 'new', name, type } }. */
function resolveAccountMatch(source, accounts) {
  const out = {};
  for (const n of accountNamesIn(source)) {
    if (source.accountMatch?.[n]) { out[n] = source.accountMatch[n]; continue; }
    const clean = cleanAccountName(n).toLowerCase();
    const hit = accounts.find((a) => !a.archived && [clean, n.toLowerCase()].includes(a.name.toLowerCase()));
    out[n] = hit ? { to: hit.id } : { to: 'new', name: cleanAccountName(n), type: guessAccountType(n) };
  }
  return out;
}

export function ImportPage() {
  const data = useData();
  const { accounts, userId, reload } = data;
  const [accountId, setAccountId] = useState(() => accounts.find((a) => !a.archived && ['checking', 'savings', 'credit_card'].includes(a.type))?.id || '');
  const [source, setSource] = useState(null); // what was read from the file
  const [review, setReview] = useState(null); // rows ready to import
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const [fromTracker, setFromTracker] = useState(false); // this file came from "Import a spreadsheet tracker"
  const [trackerHint, setTrackerHint] = useState(null); // a workbook that also has balance history or a budget
  const account = accounts.find((a) => a.id === accountId);

  function reset() {
    setSource(null); setReview(null); setError(''); setResult(null); setTrackerHint(null);
  }

  // A workbook handed over by the tracker page: read it straight away.
  useEffect(() => {
    const handed = takeImportFile();
    if (!handed) return;
    Promise.resolve().then(() => { setFromTracker(handed.fromTracker); readFile(handed.file); });
    // Only on opening the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFromTracker(false);
    readFile(file);
  }

  async function readFile(file) {
    reset();
    setBusy(true);
    try {
      const read = await readStatementFile(file);
      if (read.kind === 'ofx') {
        if (!read.transactions.length) throw new Error('No transactions were found in this file.');
        if (!accountId) throw new Error('Choose which account this file is for (above), then pick the file again.');
        setSource({ kind: 'ofx', fileName: file.name, transactions: read.transactions });
        await buildReview(read.transactions, file.name, null, null, read.endingBalance);
      } else {
        const sheets = read.sheets.filter((s) => s.rows.length);
        if (!sheets.length) throw new Error('This file is empty.');
        const best = Math.max(0, sheets.findIndex((s) => /transaction/i.test(s.name) && findHeaderRow(s.rows) >= 0));
        if (sheets.length > 1) {
          const found = analyzeWorkbook(sheets, todayISO());
          if (found.history || found.budget) setTrackerHint({ file, found });
        }
        setSource(await prepareSheet({ kind: 'table', pdf: Boolean(read.pdf), endingBalance: read.endingBalance || null, fileName: file.name, sheets }, best));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  /** Work out headers and a column mapping for one sheet, reusing a saved layout when we know it. */
  async function prepareSheet(src, sheetIndex, headerRowOverride) {
    const rows = src.sheets[sheetIndex].rows;
    const headerRow = headerRowOverride ?? findHeaderRow(rows);
    const width = Math.max(...rows.slice(0, 60).map((r) => r.length));
    const headers = Array.from({ length: width }, (_, i) => (headerRow >= 0 && rows[headerRow][i] !== null && rows[headerRow][i] !== undefined && String(rows[headerRow][i]).trim() ? String(rows[headerRow][i]).trim() : `Column ${i + 1}`));
    const dataRows = rows.slice(headerRow + 1);
    const signature = headerRow >= 0 ? headerSignature(headers) : '';
    let mapping = null;
    let remembered = false;
    if (signature) {
      const saved = check(await supabase.from('import_profiles').select('mapping').eq('header_signature', signature).maybeSingle());
      if (saved) { mapping = saved.mapping; remembered = true; }
    }
    if (!mapping) {
      mapping = guessMapping(headers, dataRows.slice(0, 40));
      mapping.flipSign = guessFlip(mapping, dataRows.slice(0, 40), account?.type);
    } else if (mapping.balance === undefined) {
      // Saved before the balance column was read.
      mapping = { ...mapping, balance: guessMapping(headers, dataRows.slice(0, 40)).balance };
    }
    if (mapping.account === undefined) mapping = { ...mapping, account: -1 };
    return { ...src, sheetIndex, headerRow, headers, dataRows, signature, mapping, remembered, accountMatch: {} };
  }

  /**
   * match: for files with an Account column, where each named account goes
   * (see resolveAccountMatch); otherwise every row goes to the chosen account.
   * ending: the statement's closing balance { amount, date } when the file states it (OFX, PDF).
   */
  async function buildReview(allRows, fileName, errors, match = null, ending = null) {
    errors = [...(errors || [])];
    const keyFor = (r) => {
      const m = match && r.accountName ? match[r.accountName] : null;
      if (m) return m.to === 'new' ? `new:${r.accountName}` : m.to;
      return accountId || null;
    };
    const rows = [];
    for (const r of allRows) {
      const accountKey = keyFor(r);
      if (accountKey) rows.push({ ...r, accountKey });
      else errors.push({ line: r.line, reason: 'No account named on this line. Choose an account in step 1 for lines like this.' });
    }
    if (!rows.length) {
      setError('No transactions could be read with these settings. Check the columns chosen above.');
      return;
    }
    // Fingerprints count repeats within one account, so work them out account by account.
    const fps = new Array(rows.length);
    const byAccount = new Map();
    rows.forEach((r, i) => { if (!byAccount.has(r.accountKey)) byAccount.set(r.accountKey, []); byAccount.get(r.accountKey).push(i); });
    for (const idx of byAccount.values()) {
      const f = fingerprints(idx.map((i) => rows[i]));
      idx.forEach((i, j) => { fps[i] = f[j]; });
    }
    const dates = rows.map((r) => r.date).sort();
    const existingIds = [...byAccount.keys()].filter((k) => !k.startsWith('new:'));
    // Saved transactions around these dates: exact repeats (same fingerprint) are skipped, and
    // the rest are checked for the same charge written a little differently (see duplicates.js).
    const saved = existingIds.length ? await fetchAll(() => supabase.from('transactions').select('id, account_id, date, amount, description, fingerprint')
      .in('account_id', existingIds).gte('date', shiftDate(dates[0], -DUPLICATE_DAYS)).lte('date', shiftDate(dates.at(-1), DUPLICATE_DAYS)).order('id')) : [];
    const existing = new Set(saved.map((t) => `${t.account_id}|${t.fingerprint}`));
    const fileKeys = new Set(rows.map((r, i) => `${r.accountKey}|${fps[i]}`));
    const maybe = matchExisting(rows.map((r, i) => ({ ...r, duplicate: existing.has(`${r.accountKey}|${fps[i]}`) })),
      saved.filter((t) => !fileKeys.has(`${t.account_id}|${t.fingerprint}`)));
    const accountList = [...byAccount.keys()].map((key) => {
      if (key.startsWith('new:')) {
        const named = key.slice(4);
        return { key, isNew: true, name: match[named].name?.trim() || cleanAccountName(named), type: match[named].type };
      }
      return { key, isNew: false, name: accounts.find((a) => a.id === key)?.name || 'Account' };
    });
    // Ending balances, for net worth: stated by the file, or the last running balance per account.
    const balances = [...byAccount].map(([key, idx]) => {
      const b = byAccount.size === 1 && ending ? ending : endingBalanceFromRows(idx.map((i) => rows[i]));
      return b && b.date ? { key, ...b } : null;
    }).filter(Boolean);
    const newCats = new Map();
    const renamed = new Map(); // bank's category name -> the user's category it was matched to

    const out = rows.map((r, i) => {
      let category_id = null;
      let newCategory = '';
      let payee = r.payee || '';
      // Order: a category written in the file (matched to yours by name or meaning),
      // then your own rules, then built-in rules for well-known stores and card payments.
      // A tracker workbook's categories are the person's own, so they're kept even when new.
      const fromFile = r.categoryName ? findCategory(r.categoryName, data.categories) : null;
      const ownCategory = fromTracker && r.categoryName && !fromFile;
      const rule = ownCategory ? null : matchRule(r.description, data.rules) || starterMatch(r.description, data.categories);
      const label = ownCategory ? matchRule(r.description, data.rules) || starterMatch(r.description, data.categories) : null;
      if (label) payee = payee || label.payee;
      if (rule) payee = payee || rule.payee;
      if (fromFile) {
        category_id = fromFile.id;
        if (fromFile.name.toLowerCase() !== r.categoryName.toLowerCase()) renamed.set(r.categoryName, fromFile.name);
      } else if (rule) {
        category_id = rule.category_id;
      } else if (r.categoryName) {
        newCategory = r.categoryName;
        if (!newCats.has(r.categoryName.toLowerCase())) newCats.set(r.categoryName.toLowerCase(), { name: r.categoryName, kind: guessKind(r.categoryName) });
      }
      const similar = maybe.get(i);
      return {
        ...r, key: i, fingerprint: fps[i], duplicate: existing.has(`${r.accountKey}|${fps[i]}`) || Boolean(similar),
        maybe: similar ? { date: similar.date, description: similar.description } : null, category_id, newCategory, payee,
      };
    });
    setReview({ rows: out, errors, newCategories: [...newCats.values()], renamed: [...renamed], fileName, accounts: accountList, balances });
  }

  async function continueToReview() {
    setError('');
    setBusy(true);
    try {
      const { rows, errors } = applyMapping(source.dataRows, source.mapping, source.headerRow + 2);
      await buildReview(rows, source.fileName, errors, source.mapping.account >= 0 ? resolveAccountMatch(source, accounts) : null, source.endingBalance);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function doImport() {
    setBusy(true);
    setError('');
    try {
      // 1. Categories that appeared in the file but don't exist yet.
      const created = new Map();
      if (review.newCategories.length) {
        const inserted = check(await supabase.from('categories')
          .insert(review.newCategories.map((c, i) => ({ user_id: userId, name: c.name, kind: c.kind, sort_order: 100 + i }))).select());
        for (const c of inserted) created.set(c.name.toLowerCase(), c.id);
      }
      const toSave = review.rows.filter((r) => !r.duplicate).map((r) => ({
        ...r, category_id: r.category_id || (r.newCategory ? created.get(r.newCategory.toLowerCase()) : null) || null,
      }));

      // 2. Accounts named in the file that you don't have yet.
      const accountIds = new Map();
      for (const a of review.accounts) {
        if (!a.isNew) { accountIds.set(a.key, a.key); continue; }
        if (!toSave.some((r) => r.accountKey === a.key)) continue;
        const made = check(await supabase.from('accounts').insert({ user_id: userId, name: a.name, type: a.type }).select().single());
        accountIds.set(a.key, made.id);
      }

      // 3. One batch per account per import, so it can be undone; then the transactions.
      //    Rows already saved are skipped by the database too.
      let inserted = [];
      for (const [key, account_id] of accountIds) {
        const rows = toSave.filter((r) => r.accountKey === key);
        if (!rows.length) continue;
        const batch = check(await supabase.from('import_batches')
          .insert({ user_id: userId, account_id, file_name: review.fileName, row_count: 0 }).select().single());
        const done = await inChunks(rows, 500, async (chunk) => check(await supabase.from('transactions').upsert(chunk.map((r) => ({
          user_id: userId, account_id, date: r.date, description: r.description, payee: r.payee || '',
          amount: r.amount, category_id: r.category_id, note: r.note || '', check_number: r.checkNumber || '',
          import_batch_id: batch.id, fingerprint: r.fingerprint,
        })), { onConflict: 'user_id,account_id,fingerprint', ignoreDuplicates: true }).select('id')));
        if (done.length) check(await supabase.from('import_batches').update({ row_count: done.length }).eq('id', batch.id));
        else check(await supabase.from('import_batches').delete().eq('id', batch.id));
        inserted = inserted.concat(done);
      }

      // 4. Remember this bank's column layout.
      if (source?.kind === 'table' && source.signature) {
        check(await supabase.from('import_profiles').upsert(
          { user_id: userId, header_signature: source.signature, mapping: source.mapping, updated_at: new Date().toISOString() },
          { onConflict: 'user_id,header_signature' },
        ));
      }

      // 5. Learn rules from categorized rows, without overriding rules you already have.
      const known = new Set(data.rules.map((r) => r.pattern));
      const fresh = learnRules(toSave).filter((r) => !known.has(r.pattern));
      if (fresh.length) {
        await inChunks(fresh, 500, async (chunk) => check(await supabase.from('category_rules')
          .upsert(chunk.map((r) => ({ ...r, user_id: userId })), { onConflict: 'user_id,pattern', ignoreDuplicates: true })));
      }

      // Reload first, so pages opened from the result links see the new accounts and categories.
      await reload();
      const months = toSave.map((r) => monthKey(r.date)).sort();
      setResult({
        imported: inserted.length,
        duplicates: review.rows.length - toSave.length + (toSave.length - inserted.length),
        uncategorized: toSave.filter((r) => !r.category_id).length,
        errors: review.errors.length,
        rules: fresh.length,
        month: months.at(-1),
        newAccounts: review.accounts.filter((a) => a.isNew && accountIds.has(a.key)).map((a) => a.name),
        balances: review.balances.filter((b) => accountIds.has(b.key)).map((b) => {
          const info = review.accounts.find((a) => a.key === b.key);
          const type = info.isNew ? info.type : accounts.find((a) => a.id === b.key)?.type;
          return { accountId: accountIds.get(b.key), name: info.name, type, amount: balanceForAccount(b.amount, type), date: b.date };
        }),
      });
      if (fromTracker) tracker.transactionsDone = true;
      setSource(null);
      setReview(null);
      setHistoryKey((k) => k + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head"><h1>Import a statement</h1></div>

      <section className="card">
        <h2>1. Choose the account and file</h2>
        <p className="muted small">
          Download transactions from your bank's website as <strong>CSV</strong>, <strong>Excel (.xlsx)</strong> or <strong>OFX/QFX</strong> (sometimes called "Quicken" or "Money" format).
          A <strong>PDF statement</strong> works too; check the preview, since PDFs are harder to read.
          Overlapping date ranges are fine — transactions already imported are skipped, and ones the bank wrote a little
          differently the second time are flagged for you. To clean up ones already saved twice, use <a href="#duplicates">Find duplicates</a>.
        </p>
        <p className="muted small">
          Moving from Mint, Monarch or another app? Its export can hold all your accounts in one file: pick the file without choosing an account, and match the accounts in the next step.
        </p>
        <p className="muted small">
          Kept your finances in your own Excel workbook? <a href="#tracker">Import a spreadsheet tracker</a> to bring in its net worth history and budget as well.
        </p>
        <div className="form-row">
          <label>Account
            <select aria-label="Account" value={accountId} onChange={(e) => { setAccountId(e.target.value); reset(); }}>
              <option value="">Choose an account…</option>
              {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label>Statement file
            <input type="file" accept=".csv,.txt,.tsv,.xlsx,.xlsm,.ofx,.qfx,.qbo,.pdf" disabled={busy} onChange={onFile} />
          </label>
        </div>
        <NewAccount userId={userId} onCreated={async (a) => { await reload(); setAccountId(a.id); }} />
      </section>

      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      {busy && <div className="loading-screen">Working…</div>}

      {trackerHint && !fromTracker && (
        <Notice kind="info" onClose={() => setTrackerHint(null)}>
          This workbook also has {[trackerHint.found.history && 'net worth history', trackerHint.found.budget && 'a budget'].filter(Boolean).join(' and ')}.{' '}
          <button className="link" onClick={() => { setTrackerFile(trackerHint.file); window.location.hash = 'tracker'; }}>Import all of it as a tracker →</button>
        </Notice>
      )}
      {fromTracker && !result && (source || review) && (
        <Notice kind="info">These are the transactions from your tracker workbook. After importing them you'll go back for the balances and budget.</Notice>
      )}

      {result && (
        <Notice kind="success" onClose={() => setResult(null)}>
          Imported {result.imported} transaction{result.imported === 1 ? '' : 's'}
          {result.duplicates > 0 && `, skipped ${result.duplicates} already imported`}
          {result.errors > 0 && `, ${result.errors} line${result.errors === 1 ? '' : 's'} could not be read`}
          {result.newAccounts?.length > 0 && `, added account${result.newAccounts.length === 1 ? '' : 's'} ${result.newAccounts.join(', ')}`}
          {result.rules > 0 && `, learned ${result.rules} new category rule${result.rules === 1 ? '' : 's'}`}.{' '}
          {result.uncategorized > 0
            ? <a href="#categorize">Categorize the {result.uncategorized} new ones by store →</a>
            : result.month && <a href={`#transactions?month=${result.month}`}>See them →</a>}
          {fromTracker && <> <strong><a href="#tracker">Next: your net worth history and budget →</a></strong></>}
        </Notice>
      )}

      {result?.balances?.length > 0 && (
        <AddToNetWorth key={`networth-${historyKey}`} balances={result.balances} accounts={accounts} userId={userId} />
      )}

      {source?.kind === 'table' && !review && (
        <MappingStep source={source} busy={busy} accounts={accounts} accountId={accountId} setAccountId={setAccountId}
          onChange={(mapping) => setSource({ ...source, mapping })}
          onMatch={(accountMatch) => setSource({ ...source, accountMatch })}
          onSheet={async (i) => setSource(await prepareSheet(source, i))}
          onHeaderRow={async (n) => setSource(await prepareSheet(source, source.sheetIndex, n))}
          onContinue={continueToReview} onCancel={reset} />
      )}

      {review && (
        <ReviewStep review={review} setReview={setReview} categories={data.categories} busy={busy}
          onBack={() => (source?.kind === 'table' ? setReview(null) : reset())} onImport={doImport} />
      )}

      <ImportHistory key={historyKey} accounts={accounts} onUndone={() => reload()} />
    </>
  );
}

function MappingStep({ source, busy, accounts, accountId, setAccountId, onChange, onMatch, onSheet, onHeaderRow, onContinue, onCancel }) {
  const { mapping: m, headers, dataRows } = source;
  const set = (k, v) => onChange({ ...m, [k]: v });
  const colSelect = (k, label, optional = false) => (
    <label>{label}
      <select value={m[k]} onChange={(e) => set(k, Number(e.target.value))}>
        <option value={-1}>{optional ? '(not in this file)' : 'Choose a column…'}</option>
        {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
      </select>
    </label>
  );
  const preview = useMemo(() => applyMapping(dataRows.slice(0, PREVIEW_ROWS * 3), m, source.headerRow + 2).rows.slice(0, PREVIEW_ROWS), [dataRows, m, source.headerRow]);
  const multi = m.account >= 0;
  const match = multi ? resolveAccountMatch(source, accounts) : {};
  const setMatch = (name, changes) => onMatch({ ...match, [name]: { ...match[name], ...changes } });
  const ready = m.date >= 0 && m.description >= 0 && (m.amountMode === 'split' ? m.debit >= 0 || m.credit >= 0 : m.amount >= 0) && (m.amountMode !== 'type' || m.type >= 0)
    && (multi || Boolean(accountId));

  return (
    <section className="card">
      <h2>2. Check the columns</h2>
      {source.pdf ? (
        <Notice kind="info">This came from a PDF. Check the preview: every transaction should be there, with money out as a minus. If the signs are backwards, tick "Purchases show as positive numbers".</Notice>
      ) : source.remembered
        ? <Notice kind="success">This file has the same columns as one you imported before, so the same settings are used.</Notice>
        : <p className="muted small">These were guessed from the file. Check they look right in the preview below. They'll be remembered for next time.</p>}

      {multi ? (
        <fieldset className="account-match">
          <legend>Accounts in this file</legend>
          <p className="muted small">Each account named in the file goes to one of yours. New ones are created when you import.</p>
          <ul className="plain-list">
            {Object.entries(match).map(([name, mt]) => (
              <li key={name}>
                <span><strong>{name}</strong></span>
                <span className="match-controls">
                  <select aria-label={`Account for ${name}`} value={mt.to} onChange={(e) => setMatch(name, e.target.value === 'new'
                    ? { to: 'new', name: cleanAccountName(name), type: guessAccountType(name) } : { to: e.target.value })}>
                    <option value="new">New account</option>
                    {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  {mt.to === 'new' && (
                    <>
                      <input aria-label={`Name for new account ${name}`} value={mt.name} onChange={(e) => setMatch(name, { name: e.target.value })} />
                      <select aria-label={`Type of new account ${name}`} value={mt.type} onChange={(e) => setMatch(name, { type: e.target.value })}>
                        {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : !accountId && (
        <label className="account-pick">Which account is this file for?
          <select value="" onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Choose an account…</option>
            {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <span className="hint">No account yet? Use "+ Add a new account" in step 1.</span>
        </label>
      )}

      <div className="form-grid">
        {source.sheets.length > 1 && (
          <label>Sheet
            <select value={source.sheetIndex} onChange={(e) => onSheet(Number(e.target.value))}>
              {source.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
            </select>
          </label>
        )}
        <label>Column names are on row
          <input type="number" min={0} max={50} value={source.headerRow + 1} onChange={(e) => onHeaderRow(Math.max(-1, Number(e.target.value) - 1))} />
          <span className="hint">0 = the file has no column names</span>
        </label>
        {colSelect('date', 'Date')}
        <label>Date format
          <select value={m.dateFormat} onChange={(e) => set('dateFormat', e.target.value)}>
            <option value="mdy">Month first (12/31/2026)</option>
            <option value="dmy">Day first (31/12/2026)</option>
            <option value="ymd">Year first (2026-12-31)</option>
          </select>
        </label>
        {colSelect('description', 'Description')}
        <label>How amounts are shown
          <select value={m.amountMode} onChange={(e) => set('amountMode', e.target.value)}>
            <option value="signed">One amount column (minus = money out)</option>
            <option value="type">Amount column + a Debit/Credit column</option>
            <option value="split">Separate money-out and money-in columns</option>
          </select>
        </label>
        {m.amountMode !== 'split' && colSelect('amount', 'Amount')}
        {m.amountMode === 'type' && colSelect('type', 'Debit / Credit column')}
        {m.amountMode === 'split' && colSelect('debit', 'Money out column')}
        {m.amountMode === 'split' && colSelect('credit', 'Money in column')}
        {m.amountMode === 'signed' && (
          <label className="check">
            <input type="checkbox" checked={m.flipSign} onChange={(e) => set('flipSign', e.target.checked)} />
            Purchases show as positive numbers (common for credit cards)
          </label>
        )}
        {colSelect('payee', 'Short name / label', true)}
        {colSelect('category', 'Category', true)}
        {colSelect('checkNumber', 'Check number', true)}
        {colSelect('note', 'Note / memo', true)}
        {colSelect('account', 'Account name (files with several accounts)', true)}
        {!source.pdf && colSelect('balance', 'Balance (for net worth)', true)}
      </div>

      <h3>Preview</h3>
      {preview.length ? (
        <div className="table-scroll">
          <table className="grid compact">
            <thead><tr><th>Date</th><th>Description</th>{multi && <th>Account</th>}{m.payee >= 0 && <th>Short name</th>}{m.category >= 0 && <th>Category</th>}<th className="num">Amount</th></tr></thead>
            <tbody>
              {preview.map((r) => (
                <tr key={r.line}>
                  <td>{formatDate(r.date)}</td><td className="wrap">{r.description}</td>
                  {multi && <td>{r.accountName}</td>}
                  {m.payee >= 0 && <td>{r.payee}</td>}{m.category >= 0 && <td>{r.categoryName}</td>}
                  <td className="num"><Amount value={r.amount} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>Nothing readable yet — pick the date and amount columns.</Empty>}
      <p className="muted small">Money out should show as a minus amount and money in as a plus.</p>

      <div className="form-actions">
        <button onClick={onCancel}>Cancel</button>
        <span className="spacer" />
        <button className="primary" disabled={!ready || busy} onClick={onContinue}>Continue</button>
      </div>
    </section>
  );
}

function ReviewStep({ review, setReview, categories, busy, onBack, onImport }) {
  const several = review.accounts.length > 1;
  const accountName = new Map(review.accounts.map((a) => [a.key, a.isNew ? `${a.name} (new)` : a.name]));
  const [showDuplicates, setShowDuplicates] = useState(false);
  const fresh = review.rows.filter((r) => !r.duplicate);
  const maybes = review.rows.filter((r) => r.maybe);
  const skippedMaybes = maybes.filter((r) => r.duplicate).length;
  const dupes = review.rows.filter((r) => r.duplicate && !r.maybe).length;
  const categorized = fresh.filter((r) => r.category_id || r.newCategory).length;
  // Rows that might already be saved always show, so they can be checked.
  const shown = showDuplicates ? review.rows : review.rows.filter((r) => !r.duplicate || r.maybe);
  const setRow = (key, changes) => setReview({ ...review, rows: review.rows.map((r) => (r.key === key ? { ...r, ...changes } : r)) });
  const total = (sign) => fresh.filter((r) => Math.sign(r.amount) === sign).reduce((s, r) => s + r.amount, 0);

  return (
    <section className="card">
      <h2>3. Review and import</h2>
      <p>
        <strong>{fresh.length}</strong> new transaction{fresh.length === 1 ? '' : 's'}
        {dupes > 0 && <> · {dupes} already imported (will be skipped)</>}
        {skippedMaybes > 0 && <> · {skippedMaybes} probably already imported (skipped unless you tick "Import anyway")</>}
        {' '}· {categorized} of {fresh.length} categorized automatically
        {' '}· in {money(total(1))} · out {money(-total(-1))}
      </p>
      {several && (
        <p className="muted small">
          Into {review.accounts.length} accounts: {review.accounts.map((a) => `${accountName.get(a.key)} ${fresh.filter((r) => r.accountKey === a.key).length}`).join(' · ')}
        </p>
      )}

      {review.errors.length > 0 && (
        <details className="notice warning">
          <summary>{review.errors.length} line{review.errors.length === 1 ? '' : 's'} skipped because they aren't transactions (totals, headings, blanks)</summary>
          <ul className="small">{review.errors.slice(0, 20).map((e) => <li key={e.line}>Line {e.line}: {e.reason}</li>)}</ul>
        </details>
      )}

      {review.renamed?.length > 0 && (
        <p className="muted small">
          The file's own categories were matched to yours: {review.renamed.map(([from, to]) => `${from} → ${to}`).join(', ')}.
        </p>
      )}

      {review.newCategories.length > 0 && (
        <div className="notice info">
          <div>
            <p>These categories from the file are new and will be created. Check how each one counts:</p>
            <div className="form-grid">
              {review.newCategories.map((c, i) => (
                <label key={c.name}>{c.name}
                  <select value={c.kind} onChange={(e) => setReview({ ...review, newCategories: review.newCategories.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)) })}>
                    {CATEGORY_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {dupes > 0 && (
        <label className="check small"><input type="checkbox" checked={showDuplicates} onChange={(e) => setShowDuplicates(e.target.checked)} /> Show already-imported rows</label>
      )}

      {shown.length ? (
        <div className="table-scroll tall">
          <table className="grid compact">
            <thead><tr><th>Date</th><th>Description</th>{several && <th>Account</th>}<th>Short name</th><th>Category</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className={r.duplicate && !r.maybe ? 'dim' : ''}>
                  <td className="nowrap">{formatDate(r.date)}</td>
                  <td className="wrap">
                    {r.description}
                    {r.duplicate && !r.maybe && <span className="badge">already imported</span>}
                    {r.maybe && (
                      <span className="maybe-dup small">
                        <span className="badge warn">probably already imported</span>
                        {' '}Saved on {formatDate(r.maybe.date)} as "{r.maybe.description}".
                        <label className="check"><input type="checkbox" checked={!r.duplicate} onChange={(e) => setRow(r.key, { duplicate: !e.target.checked })} /> Import anyway</label>
                      </span>
                    )}
                  </td>
                  {several && <td className="small">{accountName.get(r.accountKey)}</td>}
                  <td><input className="cell-input" value={r.payee} disabled={r.duplicate} onChange={(e) => setRow(r.key, { payee: e.target.value })} aria-label="Short name" /></td>
                  <td>
                    {r.newCategory ? <span className="badge new">{r.newCategory} (new)</span> : (
                      <CategorySelect categories={categories} value={r.category_id} disabled={r.duplicate} aria-label="Category"
                        onChange={(v) => setRow(r.key, { category_id: v })} />
                    )}
                  </td>
                  <td className="num"><Amount value={r.amount} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty>Everything in this file has already been imported.</Empty>}

      <div className="form-actions">
        <button onClick={onBack}>Back</button>
        <span className="spacer" />
        <button className="primary" disabled={!fresh.length || busy} onClick={onImport}>
          Import {fresh.length} transaction{fresh.length === 1 ? '' : 's'}
        </button>
      </div>
    </section>
  );
}

function ImportHistory({ accounts, onUndone }) {
  const [batches, setBatches] = useState(null);
  const [error, setError] = useState('');
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const load = () => supabase.from('import_batches').select('*').order('created_at', { ascending: false }).limit(25)
    .then((r) => setBatches(check(r))).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  async function undo(b) {
    if (!window.confirm(`Undo this import? This deletes the ${b.row_count} transactions it added from "${b.file_name}", including any edits you made to them.`)) return;
    try {
      check(await supabase.from('import_batches').delete().eq('id', b.id));
      load();
      onUndone();
    } catch (e) { setError(e.message); }
  }

  if (!batches?.length) return null;
  return (
    <section className="card">
      <h2>Recent imports</h2>
      <Notice kind="error">{error}</Notice>
      <ul className="plain-list">
        {batches.map((b) => (
          <li key={b.id}>
            <div>
              <strong>{b.file_name || 'Import'}</strong>
              <div className="muted small">{names.get(b.account_id)} · {b.row_count} transactions · {new Date(b.created_at).toLocaleString()}</div>
            </div>
            <button className="danger subtle" onClick={() => undo(b)}>Undo</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
