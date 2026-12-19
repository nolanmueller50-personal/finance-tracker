import { useCallback, useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { formatDate } from '../lib/dates.js';
import { money } from '../lib/money.js';
import { loadTransactions } from '../lib/queries.js';
import { groupByStore } from '../lib/rules.js';
import { check, supabase } from '../lib/supabase.js';
import { Amount, CategorySelect, Empty, Notice } from '../components/ui.jsx';

export function Categorize() {
  const { categories, rules, userId, reload } = useData();
  const [rows, setRows] = useState(null);
  const [names, setNames] = useState({}); // group key -> label typed by the user
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => loadTransactions({ uncategorized: true }).then(setRows).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const groups = useMemo(() => groupByStore(rows || []), [rows]);

  async function categorize(g, category_id) {
    if (!category_id) return;
    const label = (names[g.key] ?? g.label).trim();
    const ids = g.rows.map((r) => r.id);
    const blank = g.rows.filter((r) => !r.payee).map((r) => r.id);
    const named = g.rows.filter((r) => r.payee).map((r) => r.id);
    const hadRule = rules.some((r) => r.pattern === g.key);
    try {
      if (blank.length) check(await supabase.from('transactions').update({ category_id, payee: label }).in('id', blank));
      if (named.length) check(await supabase.from('transactions').update({ category_id }).in('id', named));
      if (g.rule) {
        check(await supabase.from('category_rules').upsert(
          { user_id: userId, pattern: g.key, payee: label, category_id },
          { onConflict: 'user_id,pattern' },
        ));
      }
      setRows((rs) => rs.filter((r) => !ids.includes(r.id)));
      const name = categories.find((c) => c.id === category_id)?.name;
      const undo = async () => {
        try {
          if (blank.length) check(await supabase.from('transactions').update({ category_id: null, payee: '' }).in('id', blank));
          if (named.length) check(await supabase.from('transactions').update({ category_id: null }).in('id', named));
          if (g.rule && !hadRule) check(await supabase.from('category_rules').delete().eq('pattern', g.key));
          setNotice(null);
          await load();
          await reload();
        } catch (e) { setError(e.message); }
      };
      setNotice({ text: <>{label || g.key}: {ids.length} put in <strong>{name}</strong>{g.rule ? '. Future imports from this store will be too.' : '.'}</>, undo });
      await reload();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Categorize by store</h1>
        <a href="#transactions?filter=uncategorized" className="small">Show as a list →</a>
      </div>
      <p className="muted small">
        Everything that still needs a category, grouped by where it came from. Pick a category once for each store;
        it's remembered for future imports. You can fix the short name first.
      </p>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      {notice && (
        <Notice kind="success" onClose={() => setNotice(null)}>
          {notice.text}{' '}<button className="link" onClick={notice.undo}>Undo</button>
        </Notice>
      )}

      {rows === null ? <div className="loading-screen">Loading…</div> : !groups.length ? (
        <Empty>Nothing needs a category. <a href="#dashboard">Back to the dashboard →</a></Empty>
      ) : (
        <>
          <p className="small"><strong>{rows.length}</strong> transaction{rows.length === 1 ? '' : 's'} from <strong>{groups.length}</strong> place{groups.length === 1 ? '' : 's'}.</p>
          <ul className="store-list">
            {groups.map((g) => {
              const dates = g.rows.map((r) => r.date).sort();
              return (
                <li key={g.key} className="card store">
                  <div className="store-main">
                    <input className="store-name" aria-label={`Short name for ${g.key}`} value={names[g.key] ?? g.label}
                      onChange={(e) => setNames({ ...names, [g.key]: e.target.value })} />
                    <div className="muted small">
                      {g.rows.length} transaction{g.rows.length === 1 ? '' : 's'} · {money(g.total)} · {formatDate(dates[0])}{dates.length > 1 && dates.at(-1) !== dates[0] ? ` – ${formatDate(dates.at(-1))}` : ''}
                    </div>
                    <details className="small">
                      <summary className="muted">{g.rows[0].description}{g.rows.length > 1 ? ' …' : ''}</summary>
                      <ul className="store-rows">
                        {g.rows.map((r) => (
                          <li key={r.id}><span className="nowrap">{formatDate(r.date)}</span><span className="wrap">{r.description}</span><Amount value={r.amount} /></li>
                        ))}
                      </ul>
                    </details>
                  </div>
                  <CategorySelect className="store-cat" categories={categories} value={null} emptyLabel="Choose a category…"
                    aria-label={`Category for ${names[g.key] ?? g.label}`} onChange={(v) => categorize(g, v)} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
}
