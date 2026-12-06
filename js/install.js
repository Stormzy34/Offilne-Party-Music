// "Install the app" helpers. Chrome and Edge give us a prompt to show; iPhone needs manual steps.

let deferred = null;

/** True when the app was opened straight from a file on this computer (double-click) and not from a web address. */
export const fromFile = location.protocol === 'file:';

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canPrompt = () => !!deferred;

export function initInstall(onChange) {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    onChange();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    onChange();
  });
}

export async function promptInstall() {
  if (!deferred) return false;
  deferred.prompt();
  const choice = await deferred.userChoice.catch(() => ({}));
  deferred = null;
  return choice.outcome === 'accepted';
}
