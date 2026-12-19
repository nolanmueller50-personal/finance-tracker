// "Will I reach my retirement goal?" A simple yearly projection in two parts: investment
// accounts grow by an investment return each year, while savings, checking and debt get no
// growth (the careful assumption). Each year you add what you invest and what you put in
// savings, both rising with your pay (raises roughly keeping up with inflation).
// Amounts are in future dollars.

import { round2 } from './money.js';

/**
 * invested: investment accounts now; other: the rest of net worth (cash minus debt), not grown;
 * investedSaving / otherSaving: what goes into each this year; raise and growth as fractions
 * (0.03 = 3%); age now; retireAge; goal. Saving is added at the end of each year.
 * Returns {
 *   path: [{ age, year, value }] from now to retireAge (or to maxAge when the goal is later),
 *   atRetirement, reachAge (age the goal is reached, or null by maxAge),
 *   needed (extra yearly investing needed now, rising with raises, to reach the goal by retireAge; 0 when on track),
 * }
 */
export function projectRetirement({ invested, other = 0, investedSaving, otherSaving = 0, raise, growth, age, retireAge, goal, year, maxAge = 100 }) {
  const all = [{ age, year, value: invested + other }];
  let inv = invested, oth = other, add = investedSaving, keep = otherSaving;
  for (let a = age + 1; a <= Math.max(maxAge, retireAge); a++) {
    inv = inv * (1 + growth) + add;
    oth += keep;
    add *= 1 + raise;
    keep *= 1 + raise;
    all.push({ age: a, year: year + (a - age), value: inv + oth });
  }
  const reached = goal > 0 ? all.find((p) => p.value >= goal) : null;
  const reachAge = reached ? reached.age : null;
  const atRetirement = (all.find((p) => p.age === retireAge) || all[0]).value;
  // Show up to retirement, or on to the age the goal is reached when that's later.
  const end = Math.max(retireAge, reachAge ?? retireAge);
  const path = all.filter((p) => p.age <= end).map((p) => ({ ...p, value: round2(p.value) }));

  const n = Math.max(0, retireAge - age);
  // Extra investing C (rising with raises) that closes the gap: C * sum_{k<n} (1+r)^k (1+g)^(n-1-k).
  let factor = 0;
  for (let k = 0; k < n; k++) factor += (1 + raise) ** k * (1 + growth) ** (n - 1 - k);
  const gap = goal - atRetirement;
  const needed = gap <= 0 || !factor ? 0 : gap / factor;
  return { path, atRetirement: round2(atRetirement), reachAge, needed: round2(needed) };
}

/**
 * What's being saved per year now, from whole months of a monthlySummary: average
 * (income − spending) × 12, and of that, what went to investments (savings-kind categories).
 * Returns { yearly, invested, months } or null when there are no months.
 */
export function yearlySavingFrom(summary, monthKeys) {
  const months = monthKeys.filter((k) => summary.has(k));
  if (!months.length) return null;
  const avg = (f) => monthKeys.reduce((t, k) => t + (summary.get(k)?.[f] || 0), 0) / monthKeys.length;
  return { yearly: round2(avg('net') * 12), invested: round2(avg('savings') * 12), months: monthKeys.length };
}
