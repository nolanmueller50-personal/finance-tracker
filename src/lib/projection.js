// "Will I reach my retirement goal?" A simple yearly projection: what you have now grows
// by an investment return each year, and you add what you save, which rises each year
// with your pay (raises roughly keeping up with inflation). Amounts are in future dollars.

import { round2 } from './money.js';

/**
 * start: net worth now; yearlySaving: what's saved this year; raise and growth as fractions
 * (0.03 = 3%); age now; retireAge; goal. Saving is added at the end of each year.
 * Returns {
 *   path: [{ age, year, value }] from now to retireAge (or to maxAge when the goal is later),
 *   atRetirement, reachAge (age the goal is reached, or null by maxAge),
 *   needed (yearly saving needed now, rising with raises, to reach the goal by retireAge; 0 when on track),
 * }
 */
export function projectRetirement({ start, yearlySaving, raise, growth, age, retireAge, goal, year, maxAge = 100 }) {
  const all = [{ age, year, value: start }];
  let value = start;
  let saving = yearlySaving;
  for (let a = age + 1; a <= Math.max(maxAge, retireAge); a++) {
    value = value * (1 + growth) + saving;
    saving *= 1 + raise;
    all.push({ age: a, year: year + (a - age), value });
  }
  const reached = goal > 0 ? all.find((p) => p.value >= goal) : null;
  const reachAge = reached ? reached.age : null;
  const atRetirement = (all.find((p) => p.age === retireAge) || all[0]).value;
  // Show up to retirement, or on to the age the goal is reached when that's later.
  const end = Math.max(retireAge, reachAge ?? retireAge);
  const path = all.filter((p) => p.age <= end).map((p) => ({ ...p, value: round2(p.value) }));

  const n = Math.max(0, retireAge - age);
  // Saving needed: goal = start*(1+g)^n + C * sum_{k<n} (1+r)^k (1+g)^(n-1-k), solved for C.
  let factor = 0;
  for (let k = 0; k < n; k++) factor += (1 + raise) ** k * (1 + growth) ** (n - 1 - k);
  const gap = goal - start * (1 + growth) ** n;
  const needed = gap <= 0 || !factor ? 0 : gap / factor;
  return { path, atRetirement: round2(atRetirement), reachAge, needed: round2(needed) };
}

/**
 * What's being saved per year now, from whole months of a monthlySummary: average
 * (income − spending) × 12. Returns { yearly, months } or null when there are no months.
 */
export function yearlySavingFrom(summary, monthKeys) {
  const months = monthKeys.filter((k) => summary.has(k));
  if (!months.length) return null;
  const net = monthKeys.reduce((t, k) => t + (summary.get(k)?.net || 0), 0) / monthKeys.length;
  return { yearly: round2(net * 12), months: monthKeys.length };
}
