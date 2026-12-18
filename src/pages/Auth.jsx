import { useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { Notice } from '../components/ui.jsx';

const siteUrl = () => window.location.origin + import.meta.env.BASE_URL;

export function AuthScreen() {
  const [mode, setMode] = useState('signin'); // signin | signup | reset
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ kind: '', text: '' });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg({ kind: '', text: '' });
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: siteUrl() } });
        if (error) throw error;
        if (!data.session) setMsg({ kind: 'success', text: 'Account created. Check your email and click the confirmation link, then sign in.' });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() });
        if (error) throw error;
        setMsg({ kind: 'success', text: 'If that email has an account, a reset link is on its way.' });
      }
    } catch (err) {
      setMsg({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={submit}>
        <h1 className="brand">Finance Tracker</h1>
        <p className="muted">{mode === 'signup' ? 'Create your free account. Only you can see your data.' : mode === 'reset' ? 'We will email you a link to set a new password.' : 'Sign in to your account.'}</p>
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        {mode !== 'reset' && (
          <label>Password
            <input type="password" required minLength={8} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        <Notice kind={msg.kind}>{msg.text}</Notice>
        <button className="primary" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}
        </button>
        <div className="auth-links">
          {mode !== 'signin' && <button type="button" className="link" onClick={() => setMode('signin')}>Have an account? Sign in</button>}
          {mode !== 'signup' && <button type="button" className="link" onClick={() => setMode('signup')}>New here? Create an account</button>}
          {mode !== 'reset' && <button type="button" className="link" onClick={() => setMode('reset')}>Forgot password?</button>}
        </div>
      </form>
    </div>
  );
}

export function SetNewPassword({ onDone }) {
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState({ kind: '', text: '' });
  async function submit(e) {
    e.preventDefault();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) setMsg({ kind: 'error', text: error.message });
    else onDone();
  }
  return (
    <div className="auth-wrap">
      <form className="card auth-card" onSubmit={submit}>
        <h1 className="brand">Set a new password</h1>
        <label>New password<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <Notice kind={msg.kind}>{msg.text}</Notice>
        <button className="primary">Save password</button>
      </form>
    </div>
  );
}
