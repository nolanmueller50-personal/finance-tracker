import { useEffect, useState } from 'react';
import { canPrompt, installDone, isIOS, isStandalone, onInstallChange, promptInstall } from '../lib/install.js';

/** How to put the tracker on the home screen, for whatever device this is. */
export function InstallApp({ onChange }) {
  const [, setTick] = useState(0);
  useEffect(() => onInstallChange(() => { setTick((t) => t + 1); onChange?.(); }), [onChange]);

  if (isStandalone()) return <p className="small">✓ You're using the home-screen app.</p>;

  const markDone = () => { localStorage.setItem('appInstalled', '1'); setTick((t) => t + 1); onChange?.(); };
  const done = installDone();

  return (
    <div className="install small">
      {canPrompt() ? (
        <button type="button" className="primary" onClick={promptInstall}>Add to home screen</button>
      ) : isIOS() ? (
        <p>In <strong>Safari</strong>, tap the <strong>Share</strong> button <span aria-hidden="true">(□↑)</span>, then <strong>Add to Home Screen</strong>.</p>
      ) : (
        <p>
          On a phone, open your browser's menu (⋮) and choose <strong>Add to Home screen</strong> or <strong>Install app</strong>.
          On a computer in Chrome or Edge, click the install icon at the right end of the address bar.
        </p>
      )}
      {!done && <button type="button" className="link" onClick={markDone}>I've done this</button>}
      {done && <p className="muted">✓ Marked as added.</p>}
    </div>
  );
}
