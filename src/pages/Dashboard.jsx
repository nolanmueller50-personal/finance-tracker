import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { addMonths, formatDate, monthEndExclusive, monthKey, monthLabel, todayISO } from '../lib/dates.js';
import { averageSummary, budgetByCategory, monthlySummary, netWorth } from '../lib/finance.js';
import { money, money0, percent } from '../lib/money.js';
import { countUncategorized, loadSnapshots, loadTransactions, transactionDateRange } from '../lib/queries.js';
import { Empty, Notice } from '../components/ui.jsx';
import { Meter } from '../components/Meter.jsx';

const GRID_MONTHS = 6;
const LOAD_MONTHS = 12; // enough for the longest average
const PERIODS = [
  { months: 1, label: 'Month' },
  { months: 3, label: '3-mo avg' },
  { months: 6, label: '6-mo avg' },
  { months: 12, label: '12-mo avg' },
];

export function Dashboard() {
  const { categories, categoriesById, budgetItems, accounts, settings } = useData();
  const [range, setRange] = useState(null);
  const [month, setMonth] = useState(null);
  const [period, setPeriod] = useState(() => Number(localStorage.getItem('dashboardPeriod')) || 1);
  useEffect(() => { localStorage.setItem('dashboardPeriod', String(period)); }, [period]);
  const [txns, setTxns] = useState(null);
  const [snapshots, setSnapshots] = useState([]);
  const [uncategorized, setUncategorized] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([transactionDateRange(), loadSnapshots(), countUncategorized()])
      .then(([r, snaps, n]) => {
        setRange(r);
        setSnapshots(snaps);
        setUncategorized(n);
        const now = monthKey(todayISO());
        setMonth(r.last && monthKey(r.last) < now ? monthKey(r.last) : now);
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!month) return;
    loadTransactions({ from: `${addMonths(month, -(LOAD_MONTHS - 1))}-01`, to: monthEndExclusive(month) })
      .then(setTxns)
      .catch((e) => setError(e.message));
  }, [month]);

  const summary = useMemo(() => monthlySummary(txns || [], categoriesById), [txns, categoriesById]);
  const budget = useMemo(() => budgetByCategory(budgetItems), [budgetItems]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!range || !month || (range.first && !txns)) return <div className="loading-screen">Loading…</div>;

  if (!range.first) {
    return (
      <>
        <h1>Welcome</h1>
        <div className="card">
          <p>Your tracker is empty. To get started:</p>
          <ol className="steps">
            <li><a href="#settings">Add your accounts</a> (checking, savings, retirement, loans…).</li>
            <li><a href="#import">Import a statement</a> downloaded from your bank (CSV, Excel or OFX/QFX).</li>
            <li><a href="#budget">Set up your monthly budget</a>.</li>
            <li><a href="#networth">Record your account balances</a> to track net worth.</li>
          </ol>
        </div>
      </>
    );
  }

  const months = Array.from({ length: GRID_MONTHS }, (_, i) => addMonths(month, -i));
  const firstMonth = monthKey(range.first);
  const lastMonth = monthKey(todayISO()) > monthKey(range.last) ? monthKey(todayISO()) : monthKey(range.last);

  // The months being averaged: the chosen month and the ones before it, but not before the tracker starts.
  const avgMonths = Array.from({ length: period }, (_, i) => addMonths(month, -i)).filter((k) => k >= firstMonth);
  const averaging = period > 1;
  const m = averaging
    ? averageSummary(summary, avgMonths)
    : summary.get(month) || { byCategory: new Map(), income: 0, expense: 0, savings: 0, net: 0, afterSavings: 0, uncategorizedCount: 0 };
  const periodLabel = averaging
    ? `average per month, ${monthLabel(avgMonths.at(-1), true)} – ${monthLabel(month, true)}${avgMonths.length < period ? ` (only ${avgMonths.length} month${avgMonths.length === 1 ? '' : 's'} of data)` : ''}`
    : monthLabel(month);
  const txLink = (id) => (averaging ? `#transactions?month=all&category=${id}` : `#transactions?month=${month}&category=${id}`);
  const per = averaging ? ' / mo' : '';

  const rowsFor = (kind) => categories
    .filter((c) => c.kind === kind)
    .map((c) => ({ c, actual: m.byCategory.get(c.id) || 0, budget: budget.get(c.id) || 0 }))
    .filter((r) => r.actual !== 0 || r.budget !== 0)
    .sort((a, b) => b.budget - a.budget || b.actual - a.actual);

  const latest = snapshots.at(-1);
  const nw = latest ? netWorth(latest.balances, accounts) : null;
  const goal = Number(settings?.retirement_goal) || 0;

  return (
    <>
      <div className="page-head">
        <h1>Dashboard</h1>
        <div className="head-controls">
          <div className="segmented" role="group" aria-label="Show">
            {PERIODS.map((p) => (
              <button key={p.months} aria-pressed={period === p.months} className={period === p.months ? 'on' : ''} onClick={() => setPeriod(p.months)}>{p.label}</button>
            ))}
          </div>
          <div className="month-picker">
            <button className="icon-btn" aria-label="Previous month" disabled={month <= firstMonth} onClick={() => setMonth(addMonths(month, -1))}>‹</button>
            <strong>{monthLabel(month)}</strong>
            <button className="icon-btn" aria-label="Next month" disabled={month >= lastMonth} onClick={() => setMonth(addMonths(month, 1))}>›</button>
          </div>
        </div>
      </div>
      {averaging && <p className="muted small period-note">Showing the {periodLabel}. Good for bills that don't come every month, like insurance.</p>}

      {uncategorized > 0 && (
        <Notice kind="warning"><a href="#transactions?filter=uncategorized">{uncategorized} transaction{uncategorized === 1 ? '' : 's'} need a category →</a></Notice>
      )}

      <section className="tiles">
        <Tile label={`Income${per}`} value={money(m.income)} />
        <Tile label={`Spending${per}`} value={money(m.expense)} />
        <Tile label={`Invested & saved${per}`} value={money(m.savings)} />
        <Tile label={`Net (income − spending)${per}`} value={money(m.net)} sub={`${money(m.afterSavings)} left after investing`} />
      </section>

      <div className="two-col">
        <section className="card">
          <h2>Spending vs budget{averaging && <span className="muted small"> · monthly average</span>}</h2>
          {rowsFor('expense').length ? (
            <div className="meter-list">
              {rowsFor('expense').map((r) => <Meter key={r.c.id} label={r.c.name} actual={r.actual} budget={r.budget} limit href={txLink(r.c.id)} />)}
            </div>
          ) : <Empty>No spending {averaging ? 'in these months' : 'this month'}.</Empty>}
          <p className="muted small">Budget amounts come from the <a href="#budget">Budget</a> page.</p>
        </section>

        <div className="stack">
          <section className="card">
            <h2>Income vs plan</h2>
            {rowsFor('income').length ? (
              <div className="meter-list">
                {rowsFor('income').map((r) => <Meter key={r.c.id} label={r.c.name} actual={r.actual} budget={r.budget} href={txLink(r.c.id)} />)}
              </div>
            ) : <Empty>No income recorded {averaging ? 'in these months' : 'this month'}.</Empty>}
          </section>
          <section className="card">
            <h2>Investing & savings vs plan</h2>
            {rowsFor('savings').length ? (
              <div className="meter-list">
                {rowsFor('savings').map((r) => <Meter key={r.c.id} label={r.c.name} actual={r.actual} budget={r.budget} href={txLink(r.c.id)} />)}
              </div>
            ) : <Empty>Nothing invested {averaging ? 'in these months' : 'this month'}.</Empty>}
          </section>
          <section className="card">
            <div className="card-head"><h2>Net worth</h2><a href="#networth" className="small">Details →</a></div>
            {nw ? (
              <>
                <div className="hero-number">{money0(nw.nonProperty)}</div>
                <p className="muted small">Not counting property · as of {formatDate(latest.date)}</p>
                <dl className="kv">
                  <dt>Cash</dt><dd>{money0(nw.cash)}</dd>
                  <dt>Investments</dt><dd>{money0(nw.investments)}</dd>
                  {nw.debt > 0 && <><dt>Debt</dt><dd>−{money0(nw.debt)}</dd></>}
                  {(nw.property > 0 || nw.mortgage > 0) && <><dt>Total incl. property</dt><dd>{money0(nw.total)}</dd></>}
                </dl>
                {goal > 0 && <Meter label={`${percent(nw.nonProperty / goal)} of ${money0(goal)} retirement goal`} actual={nw.nonProperty} budget={goal} hideFigure />}
              </>
            ) : <Empty>No balances recorded yet. <a href="#networth">Add them</a>.</Empty>}
          </section>
        </div>
      </div>

      <section className="card">
        <h2>Month by month</h2>
        <MonthGrid months={months} summary={summary} categories={categories} />
      </section>
    </>
  );
}

function Tile({ label, value, sub }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="tile-sub">{sub}</div>}
    </div>
  );
}

/** The SUMIFS grid from the Excel sheet: categories down, months across, totals at the bottom. */
function MonthGrid({ months, summary, categories }) {
  const groups = [
    { kind: 'income', label: 'Income', total: 'Total income', field: 'income' },
    { kind: 'expense', label: 'Spending', total: 'Total spending', field: 'expense' },
    { kind: 'savings', label: 'Investing & savings', total: 'Total invested', field: 'savings' },
  ];
  const cell = (key, fn) => { const s = summary.get(key); return s ? fn(s) : 0; };
  const fmt = (n) => (n ? money0(n) : <span className="muted">–</span>);
  return (
    <div className="table-scroll">
      <table className="grid">
        <thead>
          <tr><th scope="col">Category</th>{months.map((k) => <th scope="col" key={k} className="num">{monthLabel(k, true)}</th>)}</tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const cats = categories.filter((c) => c.kind === g.kind && months.some((k) => cell(k, (s) => s.byCategory.get(c.id))));
            return [
              <tr key={g.kind} className="group-row"><th scope="rowgroup" colSpan={months.length + 1}>{g.label}</th></tr>,
              ...cats.map((c) => (
                <tr key={c.id}>
                  <th scope="row">{c.name}</th>
                  {months.map((k) => <td key={k} className="num">{fmt(cell(k, (s) => s.byCategory.get(c.id)))}</td>)}
                </tr>
              )),
              <tr key={`${g.kind}-total`} className="total-row">
                <th scope="row">{g.total}</th>
                {months.map((k) => <td key={k} className="num">{fmt(cell(k, (s) => s[g.field]))}</td>)}
              </tr>,
            ];
          })}
          <tr className="total-row strong">
            <th scope="row">Net money (income − spending)</th>
            {months.map((k) => <td key={k} className="num">{fmt(cell(k, (s) => s.net))}</td>)}
          </tr>
          <tr className="total-row">
            <th scope="row">Left after investing</th>
            {months.map((k) => <td key={k} className="num">{fmt(cell(k, (s) => s.afterSavings))}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
