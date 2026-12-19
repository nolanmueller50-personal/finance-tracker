import { useState } from 'react';
import { ACCOUNT_TYPES } from '../lib/finance.js';
import { check, supabase } from '../lib/supabase.js';
import { Notice } from './ui.jsx';

/** "+ Add a new account" link that opens a one-line form. Calls onCreated(account). */
export function NewAccount({ userId, onCreated, defaultType = 'checking', label = '+ Add a new account' }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState(defaultType);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return <button type="button" className="link" onClick={() => setOpen(true)}>{label}</button>;

  async function create() {
    if (!name.trim()) return setError('Enter a name for the account.');
    setBusy(true);
    try {
      const a = check(await supabase.from('accounts').insert({ user_id: userId, name: name.trim(), type }).select().single());
      setOpen(false); setName(''); setError('');
      await onCreated(a);
    } catch (err) {
      setError(/duplicate/.test(err.message) ? 'You already have an account with that name.' : err.message);
    } finally {
      setBusy(false);
    }
  }

  // Not a <form>: this can sit inside another form (the balance update).
  return (
    <div className="inline-form" role="group" aria-label="New account">
      <input autoFocus placeholder="Account name, e.g. Chase Checking" aria-label="Account name" value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } }} />
      <select value={type} aria-label="Account type" onChange={(e) => setType(e.target.value)}>
        {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select>
      <button type="button" className="primary" disabled={busy} onClick={create}>Add</button>
      <button type="button" onClick={() => { setOpen(false); setError(''); }}>Cancel</button>
      <Notice kind="error">{error}</Notice>
    </div>
  );
}
