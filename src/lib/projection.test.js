import { describe, expect, it } from 'vitest';
import { projectRetirement, yearlySavingFrom } from './projection.js';

describe('retirement projection', () => {
  const base = { start: 100000, yearlySaving: 10000, raise: 0.03, growth: 0.07, age: 30, retireAge: 65, year: 2026 };

  it('grows savings and adds rising yearly saving', () => {
    const r = projectRetirement({ ...base, goal: 1e12 });
    expect(r.path[0]).toEqual({ age: 30, year: 2026, value: 100000 });
    expect(r.path[1].value).toBe(117000); // 100k * 1.07 + 10k
    expect(r.path[2].value).toBeCloseTo(117000 * 1.07 + 10300, 2); // the saving rose 3%
    expect(r.path.at(-1).age).toBe(65);
    expect(r.reachAge).toBe(null);
  });

  it('finds the age the goal is reached, past retirement if need be', () => {
    const r = projectRetirement({ ...base, goal: 2000000 });
    expect(r.reachAge).toBeGreaterThan(30);
    expect(r.path.find((p) => p.age === r.reachAge).value).toBeGreaterThanOrEqual(2000000);
    expect(r.path.find((p) => p.age === r.reachAge - 1).value).toBeLessThan(2000000);
    const late = projectRetirement({ ...base, retireAge: 40, goal: 2000000 });
    expect(late.path.at(-1).age).toBe(late.reachAge); // the chart runs on to the goal
  });

  it('works out the yearly saving that reaches the goal exactly at retirement', () => {
    const r = projectRetirement({ ...base, goal: 5000000 });
    expect(r.needed).toBeGreaterThan(base.yearlySaving);
    const check = projectRetirement({ ...base, yearlySaving: r.needed, goal: 5000000 });
    expect(Math.abs(check.atRetirement - 5000000)).toBeLessThan(5);
    expect(projectRetirement({ ...base, goal: 100 }).needed).toBe(0); // already there
  });

  it('reads the yearly saving from income minus spending', () => {
    const summary = new Map([['2026-10', { net: 1000 }], ['2026-11', { net: 1500 }]]);
    expect(yearlySavingFrom(summary, ['2026-11', '2026-10', '2026-09'])).toEqual({ yearly: 10000, months: 3 });
    expect(yearlySavingFrom(new Map(), ['2026-11'])).toBe(null);
  });
});
