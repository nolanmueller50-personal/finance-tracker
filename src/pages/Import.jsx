import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { readStatementFile } from '../lib/importers/readFile.js';
import { findHeaderRow, guessFlip, guessMapping, headerSignature } from '../lib/importers/detect.js';
import { applyMapping } from '../lib/importers/normalize.js';
import { fingerprints } from '../lib/fingerprint.js';
import { learnRules, matchRule } from '../lib/rules.js';
import { ACCOUNT_TYPES, CATEGORY_KINDS, findCategory, guessKind } from '../lib/finance.js';
import { starterMatch } from '../lib/starterRules.js';
import { formatDate, monthKey } from '../lib/dates.js';
import { money } from '../lib/money.js';
import { check, fetchAll, inChunks, supabase } from '../lib/supabase.js';
import { Amount, CategorySelect, Empty, Notice } from '../components/ui.jsx';

const PREVIEW_ROWS = 6;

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
  const account = accounts.find((a) => a.id === accountId);

  function reset() {
    setSource(null); setReview(null); setError(''); setResult(null);
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    reset();
    setBusy(true);
    try {
      const read = await readStatementFile(file);
      if (read.kind === 'ofx') {
        if (!read.transactions.length) throw new Error('No transactions were found in this file.');
        setSource({ kind: 'ofx', fileName: file.name, transactions: read.transactions });
        await buildReview(read.transactions, file.name, null);
      } else {
        const sheets = read.sheets.filter((s) => s.rows.length);
        if (!sheets.length) throw new Error('This file is empty.');
        const best = Math.max(0, sheets.findIndex((s) => /transaction/i.test(s.name) && findHeaderRow(s.rows) >= 0));
        setSource(await prepareSheet({ kind: 'table', fileName: file.name, sheets }, best));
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
    }
    return { ...src, sheetIndex, headerRow, headers, dataRows, signature, mapping, remembered };
  }

  async function buildReview(rows, fileName, errors) {
    if (!rows.length) {
      setError('No transactions could be read with these settings. Check the columns chosen above.');
      return;
    }
    const fps = fingerprints(rows);
    const dates = rows.map((r) => r.date).sort();
    const existing = new Set((await fetchAll(() => supabase.from('transactions').select('fingerprint')
      .eq('account_id', accountId).gte('date', dates[0]).lte('date', dates.at(-1)).order('id'))).map((t) => t.fingerprint));
    const newCats = new Map();
    const renamed = new Map(); // bank's category name -> the user's category it was matched to

    const out = rows.map((r, i) => {
      let category_id = null;
      let newCategory = '';
      let payee = r.payee || '';
      // Order: a category written in the file (matched to yours by name or meaning),
      // then your own rules, then built-in rules for well-known stores and card payments.
      const fromFile = r.categoryName ? findCategory(r.categoryName, data.categories) : null;
      const rule = matchRule(r.description, data.rules) || starterMatch(r.description, data.categories);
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
      return { ...r, key: i, fingerprint: fps[i], duplicate: existing.has(fps[i]), category_id, newCategory, payee };
    });
    setReview({ rows: out, errors: errors || [], newCategories: [...newCats.values()], renamed: [...renamed], fileName });
  }

  async function continueToReview() {
    setError('');
    setBusy(true);
    try {
      const { rows, errors } = applyMapping(source.dataRows, source.mapping, source.headerRow + 2);
      await buildReview(rows, source.fileName, errors);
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

      // 2. One batch per import, so it can be undone.
      const batch = check(await supabase.from('import_batches')
        .insert({ user_id: userId, account_id: accountId, file_name: review.fileName, row_count: 0 }).select().single());

      // 3. The transactions. Rows already saved are skipped by the database too.
      const inserted = await inChunks(toSave, 500, async (chunk) => check(await supabase.from('transactions').upsert(chunk.map((r) => ({
        user_id: userId, account_id: accountId, date: r.date, description: r.description, payee: r.payee || '',
        amount: r.amount, category_id: r.category_id, note: r.note || '', check_number: r.checkNumber || '',
        import_batch_id: batch.id, fingerprint: r.fingerprint,
      })), { onConflict: 'user_id,account_id,fingerprint', ignoreDuplicates: true }).select('id')));

      if (inserted.length) check(await supabase.from('import_batches').update({ row_count: inserted.length }).eq('id', batch.id));
      else check(await supabase.from('import_batches').delete().eq('id', batch.id));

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

      const months = toSave.map((r) => monthKey(r.date)).sort();
      setResult({
        imported: inserted.length,
        duplicates: review.rows.length - toSave.length + (toSave.length - inserted.length),
        uncategorized: toSave.filter((r) => !r.category_id).length,
        errors: review.errors.length,
        rules: fresh.length,
        month: months.at(-1),
      });
      setSource(null);
      setReview(null);
      setHistoryKey((k) => k + 1);
      await reload();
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
          Overlapping date ranges are fine — transactions already imported are skipped.
        </p>
        <div className="form-row">
          <label>Account
            <select value={accountId} onChange={(e) => { setAccountId(e.target.value); reset(); }}>
              <option value="">Choose an account…</option>
              {accounts.filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label>Statement file
            <input type="file" accept=".csv,.txt,.tsv,.xlsx,.xlsm,.ofx,.qfx,.qbo" disabled={!accountId || busy} onChange={onFile} />
          </label>
        </div>
        <NewAccount userId={userId} onCreated={async (a) => { await reload(); setAccountId(a.id); }} />
      </section>

      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      {busy && <div className="loading-screen">Working…</div>}

      {result && (
        <Notice kind="success" onClose={() => setResult(null)}>
          Imported {result.imported} transaction{result.imported === 1 ? '' : 's'}
          {result.duplicates > 0 && `, skipped ${result.duplicates} already imported`}
          {result.errors > 0 && `, ${result.errors} line${result.errors === 1 ? '' : 's'} could not be read`}
          {result.rules > 0 && `, learned ${result.rules} new category rule${result.rules === 1 ? '' : 's'}`}.{' '}
          {result.uncategorized > 0
            ? <a href="#transactions?filter=uncategorized">Categorize the {result.uncategorized} new ones →</a>
            : result.month && <a href={`#transactions?month=${result.month}`}>See them →</a>}
        </Notice>
      )}

      {source?.kind === 'table' && !review && (
        <MappingStep source={source} busy={busy}
          onChange={(mapping) => setSource({ ...source, mapping })}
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

function NewAccount({ userId, onCreated }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState('checking');
  const [error, setError] = useState('');
  if (!open) return <button className="link" onClick={() => setOpen(true)}>+ Add a new account</button>;
  async function create(e) {
    e.preventDefault();
    try {
      const a = check(await supabase.from('accounts').insert({ user_id: userId, name: name.trim(), type }).select().single());
      setOpen(false); setName('');
      onCreated(a);
    } catch (err) { setError(err.message); }
  }
  return (
    <form className="inline-form" onSubmit={create}>
      <input required placeholder="Account name, e.g. Premier Checking" value={name} onChange={(e) => setName(e.target.value)} />
      <select value={type} onChange={(e) => setType(e.target.value)}>
        {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select>
      <button className="primary">Add</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      <Notice kind="error">{error}</Notice>
    </form>
  );
}

function MappingStep({ source, busy, onChange, onSheet, onHeaderRow, onContinue, onCancel }) {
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
  const ready = m.date >= 0 && m.description >= 0 && (m.amountMode === 'split' ? m.debit >= 0 || m.credit >= 0 : m.amount >= 0) && (m.amountMode !== 'type' || m.type >= 0);

  return (
    <section className="card">
      <h2>2. Check the columns</h2>
      {source.remembered
        ? <Notice kind="success">This file has the same columns as one you imported before, so the same settings are used.</Notice>
        : <p className="muted small">These were guessed from the file. Check they look right in the preview below. They'll be remembered for next time.</p>}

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
      </div>

      <h3>Preview</h3>
      {preview.length ? (
        <div className="table-scroll">
          <table className="grid compact">
            <thead><tr><th>Date</th><th>Description</th>{m.payee >= 0 && <th>Short name</th>}{m.category >= 0 && <th>Category</th>}<th className="num">Amount</th></tr></thead>
            <tbody>
              {preview.map((r) => (
                <tr key={r.line}>
                  <td>{formatDate(r.date)}</td><td className="wrap">{r.description}</td>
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
  const [showDuplicates, setShowDuplicates] = useState(false);
  const fresh = review.rows.filter((r) => !r.duplicate);
  const dupes = review.rows.length - fresh.length;
  const categorized = fresh.filter((r) => r.category_id || r.newCategory).length;
  const shown = showDuplicates ? review.rows : fresh;
  const setRow = (key, changes) => setReview({ ...review, rows: review.rows.map((r) => (r.key === key ? { ...r, ...changes } : r)) });
  const total = (sign) => fresh.filter((r) => Math.sign(r.amount) === sign).reduce((s, r) => s + r.amount, 0);

  return (
    <section className="card">
      <h2>3. Review and import</h2>
      <p>
        <strong>{fresh.length}</strong> new transaction{fresh.length === 1 ? '' : 's'}
        {dupes > 0 && <> · {dupes} already imported (will be skipped)</>}
        {' '}· {categorized} of {fresh.length} categorized automatically
        {' '}· in {money(total(1))} · out {money(-total(-1))}
      </p>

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
            <thead><tr><th>Date</th><th>Description</th><th>Short name</th><th>Category</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className={r.duplicate ? 'dim' : ''}>
                  <td className="nowrap">{formatDate(r.date)}</td>
                  <td className="wrap">{r.description}{r.duplicate && <span className="badge">already imported</span>}</td>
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
