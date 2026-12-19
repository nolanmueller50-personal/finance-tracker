import { useEffect, useState } from 'react';
import { configured, supabase } from './lib/supabase.js';
import { DataProvider, useData } from './data/DataContext.jsx';
import { AuthScreen, SetNewPassword } from './pages/Auth.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { Transactions } from './pages/Transactions.jsx';
import { ImportPage } from './pages/Import.jsx';
import { Budget } from './pages/Budget.jsx';
import { NetWorth } from './pages/NetWorth.jsx';
import { Settings } from './pages/Settings.jsx';
import { Categorize } from './pages/Categorize.jsx';
import { TrackerImport } from './pages/TrackerImport.jsx';
import { Duplicates } from './pages/Duplicates.jsx';
import { Notice } from './components/ui.jsx';

const PAGES = [
  { id: 'dashboard', label: 'Dashboard', icon: '◧', Component: Dashboard },
  { id: 'transactions', label: 'Transactions', icon: '≡', Component: Transactions },
  { id: 'import', label: 'Import', icon: '⇪', Component: ImportPage },
  { id: 'budget', label: 'Budget', icon: '◔', Component: Budget },
  { id: 'networth', label: 'Net worth', icon: '↗', Component: NetWorth },
  { id: 'settings', label: 'Settings', icon: '⚙', Component: Settings },
  // Not in the menu: reached from "needs a category" links. The menu highlights Transactions.
  { id: 'categorize', label: 'Categorize', Component: Categorize, hidden: true, menu: 'transactions' },
  { id: 'tracker', label: 'Import a tracker', Component: TrackerImport, hidden: true, menu: 'import' },
  { id: 'duplicates', label: 'Find duplicates', Component: Duplicates, hidden: true, menu: 'transactions' },
];

/** Pages live in the URL hash (#transactions) so the back button works. */
function useHashPage() {
  const read = () => {
    const [id, query = ''] = window.location.hash.replace(/^#\/?/, '').split('?');
    return { id: PAGES.some((p) => p.id === id) ? id : 'dashboard', params: new URLSearchParams(query) };
  };
  const [page, setPage] = useState(read);
  useEffect(() => {
    const onChange = () => { setPage(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return page;
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!configured) {
    return <div className="auth-wrap"><div className="card auth-card"><h1 className="brand">Finance Tracker</h1><Notice kind="error">Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to the .env file.</Notice></div></div>;
  }
  if (session === undefined) return <div className="loading-screen">Loading…</div>;
  if (recovering && session) return <SetNewPassword onDone={() => setRecovering(false)} />;
  if (!session) return <AuthScreen />;

  return (
    <DataProvider session={session} key={session.user.id}>
      <Shell />
    </DataProvider>
  );
}

function Shell() {
  const page = useHashPage();
  const { loading, error, session, uncategorized } = useData();
  const current = PAGES.find((p) => p.id === page.id);
  const Current = current.Component;
  const active = current.menu || current.id;

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="#dashboard">Finance Tracker</a>
        <nav className="nav" aria-label="Main">
          {PAGES.filter((p) => !p.hidden).map((p) => {
            const badge = p.id === 'transactions' && uncategorized > 0;
            return (
              <a key={p.id} href={`#${p.id}`} className={p.id === active ? 'active' : ''} aria-current={p.id === active ? 'page' : undefined}
                title={badge ? `${uncategorized} need a category` : undefined}>
                <span className="nav-icon" aria-hidden="true">{p.icon}</span>
                <span className="nav-label">{p.label}</span>
                {badge && <span className="nav-badge"><span className="visually-hidden">, </span>{uncategorized > 99 ? '99+' : uncategorized}<span className="visually-hidden"> need a category</span></span>}
              </a>
            );
          })}
        </nav>
        <div className="user">
          <span className="muted small user-email">{session.user.email}</span>
          <button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </header>
      <main className="main">
        {error ? (
          <Notice kind="error">
            Could not load your data: {error}. If this is a brand-new setup, make sure supabase/schema.sql has been run in the Supabase SQL Editor.
          </Notice>
        ) : loading ? (
          <div className="loading-screen">Loading…</div>
        ) : (
          <Current key={`${page.id}?${page.params}`} params={page.params} />
        )}
      </main>
    </div>
  );
}
