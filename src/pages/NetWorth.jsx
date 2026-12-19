import { useCallback, useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { accountGroup, NET_WORTH_GROUPS, netWorth, yearStartBaseline } from '../lib/finance.js';
import { formatDate, todayISO } from '../lib/dates.js';
import { money0, parseAmount, percent } from '../lib/money.js';
import { loadSnapshots } from '../lib/queries.js';
import { check, supabase } from '../lib/supabase.js';
import { Empty, Modal, Notice } from '../components/ui.jsx';
import { LineChart } from '../components/LineChart.jsx';
import { RetirementPlan } from '../components/RetirementPlan.jsx';
import { NewAccount } from '../components/NewAccount.jsx';

export function NetWorth() {
  const { accounts, settings, userId, reload } = useData();
  const [snapshots, setSnapshots] = useState(null);
  const [editing, setEditing] = useState(null); // snapshot or {} for new
  const [error, setError] = useState('');
  const goal = Number(settings?.retirement_goal) || 0;

  const load = useCallback(() => loadSnapshots().then(setSnapshots).catch((e) => setError(e.message)), []);
  // Lines shown on the chart: [{ key, slot }], remembered. The slot (colour) stays with the line.
  const [picked, setPicked] = useState(() => { try { return JSON.parse(localStorage.getItem('netWorthChart')) || null; } catch { return null; } });
  useEffect(() => { load(); }, [load]);

  const computed = useMemo(() => (snapshots || []).map((s, i, all) => {
    const nw = netWorth(s.balances, accounts);
    const prev = i > 0 ? netWorth(all[i - 1].balances, accounts) : null;
    const base = yearStartBaseline(s, all);
    const baseNw = base ? netWorth(base.balances, accounts) : null;
    return {
      ...s, nw,
      change: prev ? nw.nonProperty - prev.nonProperty : null,
      changePct: prev && prev.nonProperty ? (nw.nonProperty - prev.nonProperty) / Math.abs(prev.nonProperty) : null,
      ytd: baseNw ? nw.nonProperty - baseNw.nonProperty : null,
      ytdPct: baseNw && baseNw.nonProperty ? (nw.nonProperty - baseNw.nonProperty) / Math.abs(baseNw.nonProperty) : null,
    };
  }), [snapshots, accounts]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!snapshots) return <div className="loading-screen">Loading…</div>;

  const latest = computed.at(-1);
  const hasPropertyAll = computed.some((c) => c.nw.property || c.nw.mortgage);
  const accountsShown = accounts.filter((a) => !a.archived || snapshots.some((s) => s.balances.has(a.id)));
  // Everything that can be drawn: net worth, each group's total and each account.
  const options = [
    { key: 'nw', name: 'Net worth (not counting property)', value: (c) => c.nw.nonProperty },
    ...(hasPropertyAll ? [{ key: 'total', name: 'Total net worth', value: (c) => c.nw.total }] : []),
    ...NET_WORTH_GROUPS.filter((g) => accountsShown.some((a) => accountGroup(a.type) === g.key))
      .map((g) => ({ key: `g:${g.key}`, name: g.total, value: (c) => c.nw[g.key] })),
    ...accountsShown.map((a) => ({ key: `a:${a.id}`, name: a.name, account: true, value: (c) => (c.balances.has(a.id) ? Number(c.balances.get(a.id)) : null) })),
  ];
  const optionOf = new Map(options.map((o) => [o.key, o]));
  const chosen = (picked || [{ key: 'nw', slot: 1 }, ...(hasPropertyAll ? [{ key: 'total', slot: 2 }] : [])]).filter((x) => optionOf.has(x.key));
  const slotOf = new Map(chosen.map((x) => [x.key, x.slot]));
  const toggle = (key) => {
    const next = slotOf.has(key) ? chosen.filter((x) => x.key !== key)
      : chosen.length >= 8 ? chosen
        : [...chosen, { key, slot: [1, 2, 3, 4, 5, 6, 7, 8].find((n) => !chosen.some((x) => x.slot === n)) }];
    setPicked(next);
    localStorage.setItem('netWorthChart', JSON.stringify(next));
  };
  const swatch = (key, name) => {
    const on = slotOf.has(key);
    return (
      <button type="button" className={`series-toggle${on ? ' on' : ''}`} aria-pressed={on} disabled={!on && chosen.length >= 8}
        style={on ? { background: `var(--series-${slotOf.get(key)})`, borderColor: `var(--series-${slotOf.get(key)})` } : undefined}
        aria-label={`${on ? 'Hide' : 'Show'} ${name} on the chart`} title={on ? 'Shown on the chart' : 'Show on the chart'} onClick={() => toggle(key)} />
    );
  };
  // About a year's growth in net worth, for the retirement estimate when there are no transactions.
  const yearAgo = latest && [...computed].reverse().find((c) => (Date.parse(latest.date) - Date.parse(c.date)) / 864e5 >= 180);
  const perYear = (f) => (f(latest) - f(yearAgo)) / ((Date.parse(latest.date) - Date.parse(yearAgo.date)) / 864e5) * 365;
  const growthPerYear = yearAgo ? { invested: perYear((c) => c.nw.investments), other: perYear((c) => c.nw.nonProperty - c.nw.investments) } : null;
  const newest = [...computed].reverse();
  const hasProperty = computed.some((c) => c.nw.property || c.nw.mortgage);
  const shownAccounts = accounts.filter((a) => !a.archived || snapshots.some((s) => s.balances.has(a.id)));

  return (
    <>
      <div className="page-head">
        <h1>Net worth</h1>
        <button className="primary" onClick={() => setEditing({})}>+ Update balances</button>
      </div>

      {!accounts.length && <Notice kind="info">Click <strong>Update balances</strong>, add your accounts there (checking, savings, retirement, loans, property…) and type what each one holds today.</Notice>}

      {latest ? (
        <>
          <section className="tiles">
            <div className="tile"><div className="tile-label">Net worth (not counting property)</div><div className="tile-value">{money0(latest.nw.nonProperty)}</div><div className="tile-sub">as of {formatDate(latest.date)}</div></div>
            {hasProperty && <div className="tile"><div className="tile-label">Total net worth</div><div className="tile-value">{money0(latest.nw.total)}</div></div>}
            <div className="tile"><div className="tile-label">Since last update</div><div className="tile-value">{signed(latest.change)}</div><div className="tile-sub">{percent(latest.changePct)}</div></div>
            <div className="tile"><div className="tile-label">Since start of year</div><div className="tile-value">{signed(latest.ytd)}</div><div className="tile-sub">{percent(latest.ytdPct)}</div></div>
          </section>

          {computed.length > 1 && (
            <section className="card">
              <h2>Over time</h2>
              <div className="series-picker" role="group" aria-label="Lines on the chart">
                {options.filter((o) => !o.account || slotOf.has(o.key)).map((o) => (
                  <button key={o.key} type="button" className={`series-chip${slotOf.has(o.key) ? ' on' : ''}`} aria-pressed={slotOf.has(o.key)}
                    disabled={!slotOf.has(o.key) && chosen.length >= 8} onClick={() => toggle(o.key)}>
                    <i style={slotOf.has(o.key) ? { background: `var(--series-${slotOf.get(o.key)})` } : undefined} />{o.name}
                  </button>
                ))}
              </div>
              <p className="muted small">
                Tap a line to show or hide it. To chart one account, tick the box next to it in the History table below.
                {chosen.length >= 8 && ' Up to 8 lines at once.'}
              </p>
              {chosen.length ? (
                <LineChart label="Net worth over time" series={chosen.map((x) => ({
                  name: optionOf.get(x.key).name, color: `var(--series-${x.slot})`,
                  values: computed.map((c) => ({ date: c.date, value: optionOf.get(x.key).value(c) })),
                }))} />
              ) : <Empty>Pick a line above to chart it.</Empty>}
            </section>
          )}

          <RetirementPlan netWorthNow={latest.nw.nonProperty} investedNow={latest.nw.investments} growthPerYear={growthPerYear} />

          <section className="card">
            <h2>History</h2>
            <p className="muted small">Click a date to edit that update.</p>
            <div className="table-scroll">
              <table className="grid">
                <thead>
                  <tr>
                    <th scope="col">Account</th>
                    {newest.map((s) => <th scope="col" key={s.id} className="num"><button className="link" onClick={() => setEditing(s)}>{formatDate(s.date)}</button></th>)}
                  </tr>
                </thead>
                <tbody>
                  {NET_WORTH_GROUPS.map((g) => {
                    const list = shownAccounts.filter((a) => accountGroup(a.type) === g.key);
                    if (!list.length) return null;
                    return [
                      ...list.map((a) => (
                        <tr key={a.id}>
                          <th scope="row"><span className="row-head">{computed.length > 1 && swatch(`a:${a.id}`, a.name)}{a.name}</span></th>
                          {newest.map((s) => <td key={s.id} className="num">{s.balances.has(a.id) ? money0(s.balances.get(a.id)) : <span className="muted">–</span>}</td>)}
                        </tr>
                      )),
                      <tr key={g.key} className="total-row">
                        <th scope="row"><span className="row-head">{computed.length > 1 && swatch(`g:${g.key}`, g.total)}{g.total}</span></th>
                        {newest.map((s) => <td key={s.id} className="num">{money0(s.nw[g.key])}</td>)}
                      </tr>,
                    ];
                  })}
                  <tr className="total-row strong">
                    <th scope="row"><span className="row-head">{computed.length > 1 && swatch('nw', 'Net worth (not counting property)')}Net worth (not counting property)</span></th>
                    {newest.map((s) => <td key={s.id} className="num">{money0(s.nw.nonProperty)}</td>)}
                  </tr>
                  {hasProperty && (
                    <tr className="total-row strong">
                      <th scope="row"><span className="row-head">{computed.length > 1 && swatch('total', 'Total net worth')}Total net worth</span></th>
                      {newest.map((s) => <td key={s.id} className="num">{money0(s.nw.total)}</td>)}
                    </tr>
                  )}
                  {goal > 0 && (
                    <tr><th scope="row">% to retirement goal</th>{newest.map((s) => <td key={s.id} className="num">{percent(s.nw.nonProperty / goal)}</td>)}</tr>
                  )}
                  <tr><th scope="row">$ change since previous</th>{newest.map((s) => <td key={s.id} className="num">{signed(s.change)}</td>)}</tr>
                  <tr><th scope="row">$ change since start of year</th>{newest.map((s) => <td key={s.id} className="num">{signed(s.ytd)}</td>)}</tr>
                  <tr><th scope="row">% change since start of year</th>{newest.map((s) => <td key={s.id} className="num">{percent(s.ytdPct)}</td>)}</tr>
                  {[['income_note', 'Income'], ['notes', 'Notes'], ['goals', 'Goals for next year']].map(([field, label]) => (
                    computed.some((s) => s[field]) && (
                      <tr key={field} className="text-row">
                        <th scope="row">{label}</th>
                        {newest.map((s) => <td key={s.id}>{s[field]}</td>)}
                      </tr>
                    )
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : accounts.length > 0 && <Empty>No balances recorded yet. Click "Update balances" to record what's in each account today.</Empty>}

      {editing && (
        <SnapshotForm snapshot={editing} latest={snapshots.at(-1)} accounts={accounts} userId={userId} onAccountAdded={reload}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
    </>
  );
}

const signed = (n) => (n === null || n === undefined ? '—' : `${n >= 0 ? '+' : '−'}${money0(Math.abs(n))}`);

function SnapshotForm({ snapshot, latest, accounts, userId, onAccountAdded, onClose, onSaved }) {
  const isNew = !snapshot.id;
  const source = isNew ? latest : snapshot;
  const list = accounts.filter((a) => !a.archived || snapshot.balances?.has(a.id));
  const [date, setDate] = useState(snapshot.date || todayISO());
  const [values, setValues] = useState(() => Object.fromEntries(list.map((a) => [a.id, source?.balances?.has(a.id) ? String(source.balances.get(a.id)) : ''])));
  const [text, setText] = useState({ income_note: snapshot.income_note || '', notes: snapshot.notes || '', goals: snapshot.goals || '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const row = { user_id: userId, date, ...text };
      const snap = isNew
        ? check(await supabase.from('net_worth_snapshots').insert(row).select().single())
        : check(await supabase.from('net_worth_snapshots').update(row).eq('id', snapshot.id).select().single());
      const balances = list
        .map((a) => ({ account_id: a.id, value: parseAmount(values[a.id]) }))
        .filter((b) => b.value !== null)
        .map((b) => ({ user_id: userId, snapshot_id: snap.id, account_id: b.account_id, balance: b.value }));
      const cleared = list.filter((a) => parseAmount(values[a.id]) === null).map((a) => a.id);
      if (balances.length) check(await supabase.from('snapshot_balances').upsert(balances, { onConflict: 'snapshot_id,account_id' }));
      if (!isNew && cleared.length) check(await supabase.from('snapshot_balances').delete().eq('snapshot_id', snap.id).in('account_id', cleared));
      onSaved();
    } catch (err) {
      setError(/duplicate key/.test(err.message) ? 'There is already an update on that date. Pick another date or edit that one.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete the update from ${formatDate(snapshot.date)}?`)) return;
    try {
      check(await supabase.from('net_worth_snapshots').delete().eq('id', snapshot.id));
      onSaved();
    } catch (err) { setError(err.message); }
  }

  return (
    <Modal title={isNew ? 'Update balances' : `Edit ${formatDate(snapshot.date)}`} onClose={onClose} wide>
      <form className="form" onSubmit={save}>
        <label>Date<input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <p className="muted small">{isNew && latest ? 'Pre-filled with your last update. Change what moved.' : 'Enter what each account holds.'} Debts and mortgages: enter the amount you owe as a positive number.</p>
        {NET_WORTH_GROUPS.map((g) => {
          const group = list.filter((a) => accountGroup(a.type) === g.key);
          return group.length ? (
            <fieldset key={g.key}>
              <legend>{g.label}</legend>
              <div className="form-grid">
                {group.map((a) => (
                  <label key={a.id}>{a.name}
                    <input inputMode="decimal" value={values[a.id] ?? ''} placeholder="0" onChange={(e) => setValues({ ...values, [a.id]: e.target.value })} />
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null;
        })}
        {!list.length && <p>Add the accounts you want to track: each bank account, card, retirement account, loan or property.</p>}
        <NewAccount userId={userId} label={list.length ? '+ Add another account' : '+ Add an account'} onCreated={onAccountAdded} />
        <label>Income / salary note<input value={text.income_note} onChange={(e) => setText({ ...text, income_note: e.target.value })} /></label>
        <label>Notes<textarea rows={3} value={text.notes} onChange={(e) => setText({ ...text, notes: e.target.value })} /></label>
        <label>Goals for next year<textarea rows={2} value={text.goals} onChange={(e) => setText({ ...text, goals: e.target.value })} /></label>
        <Notice kind="error">{error}</Notice>
        <div className="form-actions">
          {!isNew && <button type="button" className="danger" onClick={remove}>Delete</button>}
          <span className="spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Modal>
  );
}
