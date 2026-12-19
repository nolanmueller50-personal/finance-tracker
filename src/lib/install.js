// "Add to home screen" support. Chrome/Edge/Android fire `beforeinstallprompt`
// once the page qualifies; we keep the event so a button can show the prompt later.
// iPhones have no prompt: people use Share → Add to Home Screen in Safari.

let deferred = null;
const listeners = new Set();
const notify = () => listeners.forEach((f) => f());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; notify(); });
  window.addEventListener('appinstalled', () => { deferred = null; localStorage.setItem('appInstalled', '1'); notify(); });
}

export const isStandalone = () => typeof window !== 'undefined'
  && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true);

export const isIOS = () => typeof navigator !== 'undefined'
  && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export const isPhone = () => typeof navigator !== 'undefined' && /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);

export const canPrompt = () => Boolean(deferred);

/** True when the app runs from the home screen, or the person installed it or said they did. */
export const installDone = () => isStandalone() || localStorage.getItem('appInstalled') === '1';

export async function promptInstall() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') localStorage.setItem('appInstalled', '1');
  notify();
  return outcome === 'accepted';
}

export function onInstallChange(f) {
  listeners.add(f);
  return () => listeners.delete(f);
}
