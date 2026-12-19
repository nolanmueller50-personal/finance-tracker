import { merchantKey, normalizeDescription } from './merchant.js';

/** The rule with the longest pattern contained in the description wins. */
export function matchRule(description, rules) {
  const text = normalizeDescription(description);
  let best = null;
  for (const r of rules) {
    if (r.pattern && text.includes(r.pattern) && (!best || r.pattern.length > best.pattern.length)) best = r;
  }
  return best;
}

/**
 * Build rules from transactions that already have a category: for each merchant,
 * use its most common category, and the most common label within that category.
 * Input rows: { description, payee, category_id }.
 */
export function learnRules(rows) {
  const byKey = new Map();
  for (const r of rows) {
    if (!r.category_id) continue;
    const key = merchantKey(r.description);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(r);
  }
  const rules = [];
  for (const [pattern, list] of byKey) {
    const category_id = mostCommon(list.map((r) => r.category_id));
    const payee = mostCommon(list.filter((r) => r.category_id === category_id).map((r) => (r.payee || '').trim()).filter(Boolean)) || '';
    rules.push({ pattern, payee, category_id });
  }
  return rules;
}

function mostCommon(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  let n = 0;
  for (const [v, c] of counts) if (c > n) { best = v; n = c; }
  return best;
}

/** Turn "walmart" / "WAL-MART" style keys into a readable default label. */
export function titleCase(text) {
  return String(text || '').toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

/**
 * Group uncategorized transactions by store. Words like "CHECK 1043" that
 * aren't a store are grouped by their text without numbers, and get no rule.
 */
export function groupByStore(transactions) {
  const groups = new Map();
  for (const t of transactions) {
    const merchant = merchantKey(t.description);
    const key = merchant || normalizeDescription(t.description).replace(/[\d#*.\-/]+/g, ' ').replace(/\s+/g, ' ').trim() || '(no description)';
    if (!groups.has(key)) groups.set(key, { key, rule: Boolean(merchant), rows: [], total: 0 });
    const g = groups.get(key);
    g.rows.push(t);
    g.total += Number(t.amount);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, total: Math.round(g.total * 100) / 100, label: g.rows.find((r) => r.payee)?.payee || titleCase(g.key) }))
    .sort((a, b) => b.rows.length - a.rows.length || Math.abs(b.total) - Math.abs(a.total));
}
