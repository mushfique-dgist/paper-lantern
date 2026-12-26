'use strict';
// Somebody opened an address below play/ and the worker that unlocks it is not on this device yet. Bring it here once, then open the page again.
(async () => {
  const home = new URL('./', document.currentScript?.src || location.href).pathname;
  const say = (text) => { document.getElementById('say').textContent = text; };
  if (!location.pathname.startsWith(`${home}play/`) || !navigator.serviceWorker) return;
  if (sessionStorage.getItem('brought')) { sessionStorage.removeItem('brought'); return say('Locked. Open the page with your link first, then this one works too.'); }
  sessionStorage.setItem('brought', '1');
  say('Opening…');
  const come = await navigator.serviceWorker.register(`${home}w.js`, { scope: `${home}play/` });
  const one = come.installing || come.waiting;
  if (!come.active && one) await new Promise((done) => one.addEventListener('statechange', () => one.state === 'activated' && done()));
  location.reload();
})();
