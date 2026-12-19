import { useEffect, useMemo, useState } from 'react';
import { ROLES, assignRole, columnRoles, missingRoles } from '../lib/importers/mapping.js';

const ROLE = Object.fromEntries(ROLES.map((r) => [r.key, r]));

// Matching the columns of an imported file to what the app needs. Each column of the
// file is a card showing its name and a few of its values, with a label saying how it's
// used. Labels can be dragged from the "We need" bar onto a card, picked by tapping a label
// then a card (works on phones), or chosen from the card's own menu.

const show = (v) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  return s.length > 40 ? `${s.slice(0, 38)}…` : s;
};

export function ColumnMapper({ headers, dataRows, mapping: m, onChange, pdf }) {
  const [armed, setArmed] = useState(''); // a label picked in the bar, waiting for a card
  const roles = columnRoles(m);
  const columnOf = Object.fromEntries([...roles].map(([c, k]) => [k, c]));
  const missing = missingRoles(m);
  // Only one of the two money columns: rows with money going the other way would be dropped.
  const oneSided = m.amountMode === 'split' && (m.debit < 0) !== (m.credit < 0)
    ? (m.debit < 0 ? 'Only Money in is matched, so money going out won\'t be imported.' : 'Only Money out is matched, so money coming in won\'t be imported.')
    : '';

  useEffect(() => {
    if (!armed) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setArmed(''); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [armed]);

  // A few values from each column, and which columns are entirely empty.
  const columns = useMemo(() => headers.map((name, c) => {
    const values = [];
    for (const r of dataRows) {
      const v = show(r[c]);
      if (v) values.push(v);
      if (values.length >= 3) break;
    }
    return { c, name, values };
  }), [headers, dataRows]);
  const visible = columns.filter((col) => col.values.length || roles.has(col.c) || !/^Column \d+$/.test(col.name));
  const hidden = columns.length - visible.length;

  const set = (col, role) => { onChange(assignRole(m, col, role)); setArmed(''); };
  const chip = (r) => {
    const col = columnOf[r.key];
    const done = col !== undefined;
    return (
      // A span, not a <button>: buttons can't be dragged in Firefox.
      <span key={r.key} role="button" tabIndex={0} draggable
        className={`role-chip${done ? ' done' : ''}${r.need ? ' need' : ''}${armed === r.key ? ' armed' : ''}`}
        title={r.hint || ''}
        aria-pressed={armed === r.key}
        onClick={() => setArmed(armed === r.key ? '' : r.key)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setArmed(armed === r.key ? '' : r.key); } }}
        onDragStart={(e) => { e.dataTransfer.setData('text/plain', r.key); e.dataTransfer.effectAllowed = 'move'; }}>
        {done ? '✓ ' : ''}{r.label}{done && headers[col].toLowerCase() !== r.label.toLowerCase() && <span className="role-chip-col"> · {headers[col]}</span>}
      </span>
    );
  };

  return (
    <div className="mapper">
      <div className="role-bar">
        <div className="role-group">
          <span className="role-group-label">We need</span>
          {ROLES.filter((r) => r.need).map(chip)}
          <span className="role-or">and the amount, as</span>
          {chip(ROLE.amount)}
          <span className="role-or">or</span>
          {chip(ROLE.debit)}{chip(ROLE.credit)}
        </div>
        <details className="role-group optional">
          <summary><span className="role-group-label">Optional</span> {ROLES.filter((r) => !r.need && !['amount', 'debit', 'credit'].includes(r.key) && columnOf[r.key] !== undefined).map((r) => r.label).join(', ') || 'none used'}</summary>
          {ROLES.filter((r) => !r.need && !['amount', 'debit', 'credit'].includes(r.key)).map(chip)}
        </details>
        {oneSided && !armed && <p className="small role-warn">{oneSided} Match the other column too if the file has one.</p>}
        <p className="muted small role-help">
          {armed
            ? <>Now tap the column that holds <strong>{ROLE[armed].label}</strong>. (Esc to cancel.)</>
            : missing.length
              ? <>Still needed: <strong>{missing.join(', ')}</strong>. Drag a label onto a column below, tap a label then a column, or use the menu on a column.</>
              : 'Everything needed is matched. Drag a label onto another column, or use a column\'s menu, to change it.'}
        </p>
      </div>

      <h3 className="mapper-title">Your file's columns</h3>
      <ol className={`column-cards${armed ? ' picking' : ''}`}>
        {visible.map(({ c, name, values }) => {
          const role = roles.get(c) || '';
          return (
            <li key={c} className={`column-card${role ? ' used' : ''}${ROLE[role]?.need || ROLE[role]?.money ? ' key-role' : ''}`}
              onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drop'); }}
              onDragLeave={(e) => e.currentTarget.classList.remove('drop')}
              onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('drop'); const k = e.dataTransfer.getData('text/plain'); if (ROLE[k]) set(c, k); }}>
              {armed && (
                <button type="button" className="column-pick" onClick={() => set(c, armed)}>
                  Use as {ROLE[armed].label}
                </button>
              )}
              <div className="column-name" title={name}>{name}</div>
              <ul className="column-values">
                {values.length ? values.map((v, i) => <li key={i}>{v}</li>) : <li className="muted">(empty)</li>}
              </ul>
              <select aria-label={`Use "${name}" as`} value={role} onChange={(e) => set(c, e.target.value)}>
                <option value="">Not used</option>
                {ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>
              {role === 'date' && (
                <select aria-label="Date format" className="column-extra" value={m.dateFormat} onChange={(e) => onChange({ ...m, dateFormat: e.target.value })}>
                  <option value="mdy">Month first</option>
                  <option value="dmy">Day first</option>
                  <option value="ymd">Year first</option>
                </select>
              )}
              {role === 'amount' && m.amountMode === 'signed' && (
                <label className="check small column-extra">
                  <input type="checkbox" checked={Boolean(m.flipSign)} onChange={(e) => onChange({ ...m, flipSign: e.target.checked })} />
                  Purchases are positive {pdf ? '' : '(common for cards)'}
                </label>
              )}
            </li>
          );
        })}
      </ol>
      {hidden > 0 && <p className="muted small">{hidden} empty column{hidden === 1 ? '' : 's'} not shown.</p>}
    </div>
  );
}
