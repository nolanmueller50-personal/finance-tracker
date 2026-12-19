import { useEffect, useMemo, useState } from 'react';
import { useData } from '../data/DataContext.jsx';
import { loadMonthlyHistory } from '../lib/history.js';
import { money0, parseAmount, percent } from '../lib/money.js';
import { projectRetirement, yearlySavingFrom } from '../lib/projection.js';
import { todayISO } from '../lib/dates.js';
import { check, supabase } from '../lib/supabase.js';
import { LineChart } from './LineChart.jsx';
import { Meter } from './Meter.jsx';
import { Notice } from './ui.jsx';

const DEFAULTS = { birthYear: '', retireAge: '65', saving: '', raise: '3', growth: '7' };
const LOCAL = 'retirementPlan';

/**
 * The retirement goal (editable here) and "will I get there?": a projection from today's net
 * worth (not counting property), what's being saved per year and assumed raises and growth.
 * The plan is kept in settings.plan; until that column exists it's kept on this device.
 */
export function RetirementPlan({ netWorthNow, growthPerYear }) {
  const { settings, userId, reload, categoriesById } = useData();
  const synced = settings && 'plan' in settings;
  const stored = synced ? settings.plan || {} : JSON.parse(localStorage.getItem(LOCAL) || '{}');
  const [plan, setPlan] = useState(() => ({ ...DEFAULTS, ...Object.fromEntries(Object.entries(stored).map(([k, v]) => [k, v === null ? '' : String(v)])) }));
  const [goalText, setGoalText] = useState(String(Number(settings?.retirement_goal || 0) || ''));
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => setGoalText(String(Number(settings?.retirement_goal || 0) || '')), [settings?.retirement_goal]);
  useEffect(() => { loadMonthlyHistory(categoriesById).then(setHistory).catch(() => setHistory({ empty: true })); }, [categoriesById]);

  // What's saved per year now: income − spending over the last 12 whole months, else how net worth grew.
  const auto = useMemo(() => {
    if (history && !history.empty && history.complete.length) {
      const r = yearlySavingFrom(history.summary, history.complete.slice(0, 12));
      if (r) return { yearly: r.yearly, from: `income minus spending over your last ${r.months} full month${r.months === 1 ? '' : 's'}` };
    }
    if (growthPerYear !== null && growthPerYear !== undefined) return { yearly: Math.round(growthPerYear), from: 'how much your net worth grew over the last year' };
    return null;
  }, [history, growthPerYear]);

  const goal = Number(settings?.retirement_goal) || 0;
  const year = Number(todayISO().slice(0, 4));
  const num = (v, d) => { const n = parseAmount(v); return n === null ? d : n; };
  const age = plan.birthYear ? year - num(plan.birthYear, year) : null;
  const retireAge = num(plan.retireAge, 65);
  const saving = plan.saving !== '' ? num(plan.saving, 0) : auto?.yearly ?? 0;
  const raise = num(plan.raise, 3) / 100;
  const growth = num(plan.growth, 7) / 100;
  const ready = goal > 0 && age !== null && age > 0 && age < 100 && history !== null; // wait for the saving figure
  const result = useMemo(() => (ready ? projectRetirement({ start: netWorthNow, yearlySaving: saving, raise, growth, age, retireAge, goal, year }) : null),
    [ready, netWorthNow, saving, raise, growth, age, retireAge, goal, year]);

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
        <label>Saved per year now
          <input inputMode="decimal" placeholder={auto ? String(Math.round(auto.yearly)) : '0'} {...field('saving')} />
          <span className="hint">
            {plan.saving === '' ? (auto ? `From ${auto.from}.` : 'Type what you save in a year.') : (
              <>Your own figure. <button type="button" className="link" onClick={() => { const next = { ...plan, saving: '' }; setPlan(next); savePlan(next); }}>Use my actual saving</button></>
            )}
          </span>
        </label>
        <label>Pay rises per year (%)<input inputMode="decimal" {...field('raise')} /><span className="hint">About inflation is 3%.</span></label>
        <label>Investment growth per year (%)<input inputMode="decimal" {...field('growth')} /><span className="hint">Stock market long-run average is about 7%; 5% is careful.</span></label>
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
                  {' '}Saving about <strong>{money0(result.needed)} a year</strong> ({money0(result.needed / 12)} a month) now, rising with your raises, would get you there by {retireAge}.
                </p>
              )}
              <LineChart label="Projected net worth by age" formatTitle={(i) => `Age ${result.path[i].age} · ${result.path[i].year}`} series={[
                { name: 'Projected', color: 'var(--series-1)', values: result.path.map((p) => ({ date: `${p.year}-01-01`, value: p.value })) },
                { name: 'Goal', color: 'var(--text-secondary)', dashed: true, values: result.path.map((p) => ({ date: `${p.year}-01-01`, value: goal })) },
              ]} />
              <p className="muted small">
                A simple estimate, not advice: starts from {money0(netWorthNow)}, adds {money0(saving)} this year rising {Math.round(raise * 1000) / 10}% a year,
                with {Math.round(growth * 1000) / 10}% growth a year. Amounts are in future dollars (not adjusted for inflation).
                {!synced && ' These settings are saved on this device.'}
              </p>
            </>
          )}
    </section>
  );
}
