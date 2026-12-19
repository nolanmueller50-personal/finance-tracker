import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { loadMonthlyHistory } from '../lib/history.js';
import { money0, parseAmount, percent, round2 } from '../lib/money.js';
import { projectRetirement, yearlySavingFrom } from '../lib/projection.js';
import { todayISO } from '../lib/dates.js';
import { check, supabase } from '../lib/supabase.js';
import { LineChart } from './LineChart.jsx';
import { Meter } from './Meter.jsx';
import { Notice } from './ui.jsx';

const DEFAULTS = { birthYear: '', retireAge: '65', investSaving: '', cashSaving: '', raise: '3', growth: '7' };
const LOCAL = 'retirementPlan';

/**
 * The retirement goal (editable here) and "will I get there?": a projection from today's net
 * worth (not counting property), what's invested and saved per year and assumed raises.
 * Only investment accounts grow; savings, checking and debt are given no growth, to be careful.
 * The plan is kept in settings.plan; until that column exists it's kept on this device.
 */
export function RetirementPlan({ netWorthNow, investedNow, growthPerYear }) {
  const { settings, userId, reload, categoriesById } = useData();
  const synced = settings && 'plan' in settings;
  const stored = synced ? settings.plan || {} : JSON.parse(localStorage.getItem(LOCAL) || '{}');
  const [plan, setPlan] = useState(() => ({ ...DEFAULTS, ...Object.fromEntries(Object.entries(stored).map(([k, v]) => [k, v === null ? '' : String(v)])) }));
  const [goalText, setGoalText] = useState(String(Number(settings?.retirement_goal || 0) || ''));
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => setGoalText(String(Number(settings?.retirement_goal || 0) || '')), [settings?.retirement_goal]);
  useEffect(() => { loadMonthlyHistory(categoriesById).then(setHistory).catch(() => setHistory({ empty: true })); }, [categoriesById]);

  // What's invested and saved per year now: the last 12 whole months of transactions (invested =
  // savings-kind categories, the rest of income − spending went to savings), else how balances grew.
  const auto = useMemo(() => {
    if (history && !history.empty && history.complete.length) {
      const r = yearlySavingFrom(history.summary, history.complete.slice(0, 12));
      if (r) {
        const months = `your last ${r.months} full month${r.months === 1 ? '' : 's'}`;
        return {
          invest: { yearly: r.invested, from: `What you moved to investments over ${months}. Add any 401(k) taken straight from your paycheck.` },
          cash: { yearly: round2(r.yearly - r.invested), from: `Income minus spending and investing over ${months}.` },
        };
      }
    }
    if (growthPerYear) {
      return {
        invest: { yearly: Math.round(growthPerYear.invested), from: 'How much your investments grew over the last year.' },
        cash: { yearly: Math.round(growthPerYear.other), from: 'How much your cash minus debt grew over the last year.' },
      };
    }
    return null;
  }, [history, growthPerYear]);

  const goal = Number(settings?.retirement_goal) || 0;
  const year = Number(todayISO().slice(0, 4));
  const num = (v, d) => { const n = parseAmount(v); return n === null ? d : n; };
  const age = plan.birthYear ? year - num(plan.birthYear, year) : null;
  const retireAge = num(plan.retireAge, 65);
  const investSaving = plan.investSaving !== '' ? num(plan.investSaving, 0) : auto?.invest.yearly ?? 0;
  const cashSaving = plan.cashSaving !== '' ? num(plan.cashSaving, 0) : auto?.cash.yearly ?? 0;
  const otherNow = netWorthNow - investedNow;
  const raise = num(plan.raise, 3) / 100;
  const growth = num(plan.growth, 7) / 100;
  const ready = goal > 0 && age !== null && age > 0 && age < 100 && history !== null; // wait for the saving figure
  const result = useMemo(() => (ready ? projectRetirement({ invested: investedNow, other: otherNow, investedSaving: investSaving, otherSaving: cashSaving, raise, growth, age, retireAge, goal, year }) : null),
    [ready, investedNow, otherNow, investSaving, cashSaving, raise, growth, age, retireAge, goal, year]);

  async function savePlan(next) {
    const clean = Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v === '' ? null : parseAmount(v)]));
    if (synced) {
      try {
        check(await supabase.from('settings').update({ plan: clean }).eq('user_id', userId));
        await reload();
      } catch (e) { setError(e.message); }
    } else {
      localStorage.setItem(LOCAL, JSON.stringify(clean));
    }
  }
  const field = (key) => ({
    value: plan[key],
    onChange: (e) => setPlan({ ...plan, [key]: e.target.value }),
    onBlur: () => savePlan(plan),
    onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
  });
  const savingField = (key, label, a) => (
    <label>{label}
      <input inputMode="decimal" placeholder={a ? String(Math.round(a.yearly)) : '0'} {...field(key)} />
      <span className="hint">
        {plan[key] === '' ? (a ? a.from : 'Type what you put in each year.') : (
          <>Your own figure. <button type="button" className="link" onClick={() => { const next = { ...plan, [key]: '' }; setPlan(next); savePlan(next); }}>Use my actual figure</button></>
        )}
      </span>
    </label>
  );
  async function saveGoal() {
    const v = parseAmount(goalText) ?? 0;
    if (v === goal) return;
    try {
      check(await supabase.from('settings').update({ retirement_goal: v }).eq('user_id', userId));
      await reload();
    } catch (e) { setError(e.message); }
  }

  const shortBy = result ? Math.max(0, goal - result.atRetirement) : 0;
  return (
    <section className="card retirement">
      <h2>Retirement goal</h2>
      <Notice kind="error" onClose={() => setError('')}>{error}</Notice>
      <div className="retire-inputs">
        <label>Goal
          <input inputMode="decimal" value={goalText} placeholder="e.g. 2000000" onChange={(e) => setGoalText(e.target.value)}
            onBlur={saveGoal} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        </label>
        <label>Year you were born<input inputMode="numeric" placeholder="e.g. 1998" {...field('birthYear')} /></label>
        <label>Retire at age<input inputMode="numeric" {...field('retireAge')} /></label>
        {savingField('investSaving', 'Invested per year now', auto?.invest)}
        {savingField('cashSaving', 'Added to savings per year now', auto?.cash)}
        <label>Pay rises per year (%)<input inputMode="decimal" {...field('raise')} /><span className="hint">About inflation is 3%.</span></label>
        <label>Investment growth per year (%)<input inputMode="decimal" {...field('growth')} /><span className="hint">For investment accounts only; about 7% is the stock market's long-run average. Savings, checking and debt don't grow.</span></label>
      </div>

      {goal > 0 && (
        <Meter label={`${percent(netWorthNow / goal)} of the way to ${money0(goal)} (net worth not counting property: ${money0(netWorthNow)})`} actual={netWorthNow} budget={goal} hideFigure />
      )}

      {!goal ? <p className="muted small">Set a goal to see whether you'll reach it.</p>
        : age === null ? <p className="muted small">Enter the year you were born to see whether you'll reach your goal at this rate.</p>
          : !ready ? <p className="muted small">Working it out…</p>
          : (
            <>
              {result.reachAge !== null && result.reachAge <= retireAge ? (
                <p className="verdict good"><span aria-hidden="true">✓</span> <strong>On track.</strong>{' '}
                  {result.reachAge === age ? 'You have already reached your goal.' : <>At this rate you'd reach {money0(goal)} at age <strong>{result.reachAge}</strong> ({year + result.reachAge - age}){result.reachAge < retireAge && `, ${retireAge - result.reachAge} year${retireAge - result.reachAge === 1 ? '' : 's'} before ${retireAge}`}.</>}
                  {' '}At {retireAge} you'd have about {money0(result.atRetirement)}.
                </p>
              ) : (
                <p className="verdict short"><span aria-hidden="true">!</span> <strong>Not by {retireAge} at this rate.</strong>{' '}
                  You'd have about {money0(result.atRetirement)} at {retireAge}, {money0(shortBy)} short.
                  {result.reachAge !== null && <> You'd reach the goal at {result.reachAge}.</>}
                  {' '}Investing about <strong>{money0(result.needed)} more a year</strong> ({money0(result.needed / 12)} a month) from now, rising with your raises, would get you there by {retireAge}.
                </p>
              )}
              <LineChart label="Projected net worth by age" formatTitle={(i) => `Age ${result.path[i].age} · ${result.path[i].year}`} series={[
                { name: 'Projected', color: 'var(--series-1)', values: result.path.map((p) => ({ date: `${p.year}-01-01`, value: p.value })) },
                { name: 'Goal', color: 'var(--text-secondary)', dashed: true, values: result.path.map((p) => ({ date: `${p.year}-01-01`, value: goal })) },
              ]} />
              <p className="muted small">
                A simple estimate, not advice: investments ({money0(investedNow)} now, plus {money0(investSaving)} this year) grow {Math.round(growth * 1000) / 10}% a year;
                savings, checking and debt ({money0(otherNow)} now, plus {money0(cashSaving)} this year) get no growth. What you add rises {Math.round(raise * 1000) / 10}% a year with your pay.
                Amounts are in future dollars (not adjusted for inflation).
                {!synced && ' These settings are saved on this device.'}
              </p>
            </>
          )}
    </section>
  );
}
