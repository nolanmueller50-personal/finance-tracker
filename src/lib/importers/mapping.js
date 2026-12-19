// The roles a column of an imported file can have, and the rules for choosing them
// (used by the column matching screen, components/ColumnMapper.jsx).

export const ROLES = [
  { key: 'date', label: 'Date', need: true },
  { key: 'description', label: 'Description', need: true },
  { key: 'amount', label: 'Amount (+/−)', money: true, hint: 'One column, minus = money out' },
  { key: 'debit', label: 'Money out', money: true, hint: 'Debits, withdrawals' },
  { key: 'credit', label: 'Money in', money: true, hint: 'Credits, deposits' },
  { key: 'type', label: 'Debit/Credit word', money: true, hint: 'Says "Debit" or "Credit" next to an amount' },
  { key: 'balance', label: 'Balance', hint: 'Running balance, for net worth' },
  { key: 'payee', label: 'Short name' },
  { key: 'category', label: 'Category' },
  { key: 'checkNumber', label: 'Check number' },
  { key: 'note', label: 'Note / memo' },
  { key: 'account', label: 'Account name', hint: 'Files holding several accounts' },
];

/** Which mapping fields are in use for the way amounts are shown. */
function activeKeys(m) {
  return ROLES.map((r) => r.key).filter((k) => {
    if (m.amountMode === 'split') return k !== 'amount' && k !== 'type';
    if (m.amountMode === 'type') return k !== 'debit' && k !== 'credit';
    return k !== 'debit' && k !== 'credit' && k !== 'type';
  });
}

/** The role of each column: Map(columnIndex -> role key). */
export function columnRoles(m) {
  const out = new Map();
  for (const k of activeKeys(m)) if (m[k] >= 0 && !out.has(m[k])) out.set(m[k], k);
  return out;
}

/**
 * Give column `col` the role `role` ('' = not used). A column has one role and a role one
 * column; amounts are either one column (with an optional Debit/Credit word column) or
 * separate money-out and money-in columns, and the mode follows from what's chosen.
 */
export function assignRole(m, col, role) {
  const next = { ...m };
  for (const k of activeKeys(m)) if (next[k] === col) next[k] = -1;
  // Fields that don't apply to the current mode shouldn't come back to life.
  for (const r of ROLES) if (!activeKeys(m).includes(r.key)) next[r.key] = -1;
  if (role) next[role] = col;
  if (role === 'amount' || role === 'type') { next.debit = -1; next.credit = -1; }
  if (role === 'debit' || role === 'credit') { next.amount = -1; next.type = -1; }
  next.amountMode = next.debit >= 0 || next.credit >= 0 ? 'split' : next.type >= 0 ? 'type' : 'signed';
  return next;
}

/** What still has to be chosen before importing. */
export function missingRoles(m) {
  const missing = [];
  if (m.date < 0) missing.push('Date');
  if (m.description < 0) missing.push('Description');
  const money = m.amountMode === 'split' ? m.debit >= 0 || m.credit >= 0 : m.amount >= 0;
  if (!money) missing.push('Amount (or Money out / Money in)');
  if (m.amountMode === 'type' && m.amount < 0) missing.push('Amount');
  return missing;
}

