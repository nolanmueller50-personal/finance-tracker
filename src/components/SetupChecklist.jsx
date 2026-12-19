import { useState } from 'react';
import { installDone } from '../lib/install.js';
import { InstallApp } from './InstallApp.jsx';

/**
 * Getting-started steps with live checkmarks. Shown on the Dashboard until the
 * main steps are done (or the person hides it).
 */
export function SetupChecklist({ accounts, hasTransactions, uncategorized, budgetCount, snapshotCount }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem('setupHidden') === '1');
  const [, setTick] = useState(0);
  const [showInstall, setShowInstall] = useState(false);

  const open = accounts.filter((a) => !a.archived);
  const steps = [
    {
      title: 'Add your accounts',
      done: open.length > 0,
      text: open.length ? `${open.length} account${open.length === 1 ? '' : 's'} added.` : 'Checking, savings, credit cards, retirement, loans. Just a name and a type.',
      href: '#settings', action: open.length ? 'Add more' : 'Add accounts',
    },
    {
      title: 'Import a bank statement',
      done: hasTransactions,
      text: 'Download transactions from your bank\'s website (CSV, Excel, OFX/QFX or PDF) and drop the file in. Most get a category automatically.',
      href: '#import', action: 'Import',
    },
    {
      title: 'Give everything a category',
      done: hasTransactions && uncategorized === 0,
      text: hasTransactions && uncategorized > 0
        ? `${uncategorized} left. They're grouped by store, so it's one pick per store.`
        : 'So your spending adds up correctly.',
      href: '#categorize', action: 'Categorize', disabled: !hasTransactions,
    },
    {
      title: 'Set a monthly budget',
      done: budgetCount > 0,
      text: 'One click fills it from what you actually spend; then adjust the amounts.',
      href: '#budget', action: 'Budget',
    },
    {
      title: 'Record your balances',
      done: snapshotCount > 0,
      text: 'What each account holds today. This is your net worth; update it every month or so.',
      href: '#networth', action: 'Balances',
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const installed = installDone();

  // Gone once the main steps are done; the home-screen step is also in Settings.
  if (hidden || doneCount === steps.length) return null;
  const next = steps.find((s) => !s.done);

  return (
    <section className="card checklist-card" aria-labelledby="setup-title">
      <div className="card-head">
        <h2 id="setup-title">Getting started</h2>
        <span className="muted small">{doneCount} of {steps.length} done</span>
      </div>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label="Setup progress">
        <span style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ol className="checklist">
        {steps.map((s) => (
          <li key={s.title} className={s.done ? 'done' : s === next ? 'next' : ''}>
            <span className="check-mark" aria-hidden="true">{s.done ? '✓' : ''}</span>
            <div className="check-body">
              <strong>{s.title}</strong><span className="visually-hidden">{s.done ? ' (done)' : ' (to do)'}</span>
              <div className="muted small">{s.text}</div>
            </div>
            {!s.done && !s.disabled && <a className={`button ${s === next ? 'primary' : ''}`} href={s.href}>{s.action}</a>}
          </li>
        ))}
        <li className={installed ? 'done' : ''}>
          <span className="check-mark" aria-hidden="true">{installed ? '✓' : ''}</span>
          <div className="check-body">
            <strong>Put it on your phone's home screen</strong> <span className="muted small">(optional)</span>
            <span className="visually-hidden">{installed ? ' (done)' : ' (to do)'}</span>
            {showInstall ? <InstallApp onChange={() => setTick((t) => t + 1)} /> : <div className="muted small">Opens like an app, full screen.</div>}
          </div>
          {!installed && !showInstall && <button type="button" onClick={() => setShowInstall(true)}>How</button>}
        </li>
      </ol>
      <button type="button" className="link small" onClick={() => { localStorage.setItem('setupHidden', '1'); setHidden(true); }}>
        Hide this checklist
      </button>
    </section>
  );
}
