import { useCallback, useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { formatDate } from '../lib/dates.js';
import { findDuplicates } from '../lib/duplicates.js';
import { check, fetchAll, inChunks, supabase } from '../lib/supabase.js';
import { Amount, Empty, Notice } from '../components/ui.jsx';

const FIELDS = 'id, account_id, date, description, payee, amount, category_id, note, import_batch_id, created_at';
const WHY = {
  same: 'same description',
  similar: 'similar description',
  possible: 'same amount, different description',
};

/** Transactions saved twice (overlapping statements, a pending charge that posted, one typed in by hand). */
export function Duplicates() {
  const { accounts, categoriesById, reload, refreshUncategorized } = useData();
  const [rows, setRows] = useState(null);
  const [picked, setPicked] = useState(null); // id of the copy to remove -> checked
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => fetchAll(() => supabase.from('transactions').select(FIELDS).order('date').order('id'))
    .then((list) => { setRows(list); setPicked(null); })
    .catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const pairs = useMemo(() => (rows ? findDuplicates(rows) : []), [rows]);
  const checked = picked || Object.fromEntries(pairs.map((p) => [p.remove.id, p.likely]));
  const likely = pairs.filter((p) => p.likely);
  const maybe = pairs.filter((p) => !p.likely);
  const toRemove = pairs.filter((p) => checked[p.remove.id]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));

  async function remove() {
    if (!toRemove.length) return;
    setBusy(true);
    setError('');
    try {
      const ids = toRemove.map((p) => p.remove.id);
      // Keep the full rows so Undo can put them back exactly.
      const full = await inChunks(ids, 200, async (chunk) => check(await supabase.from('transactions').select('*').in('id', chunk)));
      await inChunks(ids, 200, async (chunk) => check(await supabase.from('transactions').delete().in('id', chunk)));
      const undo = async () => {
        try {
          await inChunks(full, 200, async (chunk) => check(await supabase.from('transactions').insert(chunk)));
          setNotice(null);
          await load();
          await reload();
        } catch (e) { setError(e.message); }
      };
      setNotice({ text: `Removed ${ids.length} duplicate${ids.length === 1 ? '' : 's'}.`, undo });
      await load();
      await reload();
      refreshUncategorized();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const side = (t, label) => (
    <div className="dup-side">
      <span className="dup-label">{label}</span>
      <span className="nowrap">{formatDate(t.date)}</span>
      <span className="wrap">{t.payee ? <><strong>{t.payee}</strong> · </> : null}{t.description}</span>
      <span className="muted small">
        {t.import_batch_id ? 'imported' : 'typed in'}
        {t.category_id && ` · ${categoriesById.get(t.category_id)?.name || ''}`}
        {t.note && ` · note: ${t.note}`}
      </span>
    </div>
  );

  const list = (items) => (
    <ul className="dup-list">
      {items.map((p) => (
        <li key={p.remove.id} className="card">
          <label className="check dup-check">
            <input type="checkbox" checked={Boolean(checked[p.remove.id])}
              onChange={(e) => setPicked({ ...checked, [p.remove.id]: e.target.checked })}
              aria-label={`Remove the copy from ${formatDate(p.remove.date)}: ${p.remove.description}`} />
            <span>
              <Amount value={p.keep.amount} /> · {accountName.get(p.keep.account_id) || 'Account'} · {WHY[p.level]}
              {p.apart > 0 && `, ${p.apart} day${p.apart === 1 ? '' : 's'} apart`}
            </span>
          </label>
          <div className="dup-pair">
            {side(p.keep, 'Keep')}
            {side(p.remove, 'Remove')}
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <div className="page-head">
        <h1>Find duplicates</h1>
        <a href="#transactions" className="small">Back to transactions →</a>
      </div>
      <p className="muted small">
        Importing a statement already skips transactions that were imported before. This finds the ones that got in twice anyway:
        the bank wrote the same charge a little differently (pending, then posted), two statements of the same account in
        different formats, or a transaction you typed in that later came in a statement. Two identical charges from the same
        statement are never shown: those are real.
      </p>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      {notice && (
        <Notice kind="success" onClose={() => setNotice(null)}>
          {notice.text}{' '}<button className="link" onClick={notice.undo}>Undo</button>
        </Notice>
      )}

      {rows === null ? <div className="loading-screen">Loading…</div> : !pairs.length ? (
        <Empty>No duplicates found among your {rows.length} transactions.</Empty>
      ) : (
        <>
          {likely.length > 0 && (
            <section>
              <h2>Likely duplicates ({likely.length})</h2>
              <p className="muted small">Same account and amount, a few days apart at most, with matching descriptions, where two statements overlap.</p>
              {list(likely)}
            </section>
          )}
          {maybe.length > 0 && (
            <section>
              <h2>Worth a look ({maybe.length})</h2>
              <p className="muted small">Same account and amount close together, but they may be two real charges. Tick the ones that are the same.</p>
              {list(maybe)}
            </section>
          )}
          <div className="form-actions sticky-actions">
            <span className="muted small">The one kept is the one you've filled in more (category, note, name), else the first imported.</span>
            <span className="spacer" />
            <button className="primary" disabled={busy || !toRemove.length} onClick={remove}>
              Remove {toRemove.length} duplicate{toRemove.length === 1 ? '' : 's'}
            </button>
          </div>
        </>
      )}
    </>
  );
}
