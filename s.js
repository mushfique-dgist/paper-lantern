'use strict';
(async () => {
  const SHELL = 5; // goes up when this file changes in a way that the content must know about
  const say = (text) => { const p = document.getElementById('say'); if (p) p.textContent = text; };
  const place = 'k:' + location.pathname;
  const given = /^#k=([\w-]{43})$/.exec(location.hash);
  if (/^#k=/.test(location.hash)) history.replaceState(null, '', location.pathname); // the key does not stay in the address bar

  // The key is kept in a form that opens the page but can never be read out again: other pages at this address share its storage.
  const drawer = (how, work) => new Promise((done, fail) => {
    const ask = indexedDB.open(place, 1);
    ask.onupgradeneeded = () => ask.result.createObjectStore('key');
    ask.onerror = () => fail(ask.error);
    ask.onsuccess = () => {
      const turn = ask.result.transaction('key', how);
      const got = work(turn.objectStore('key'));
      turn.oncomplete = () => { ask.result.close(); done(got.result); };
      turn.onabort = () => { ask.result.close(); fail(turn.error); };
    };
  });
  const bytes = (text) => new TextEncoder().encode(text);
  async function keyFrom(word) {
    const raw = Uint8Array.from(atob(word.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) => c.charCodeAt(0));
    const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: bytes('content') }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }

  let word = given && given[1];
  try { word = word || localStorage.getItem(place); } catch { /* it is only there from before 23 December 2026, noon */ }
  const fromDrawer = !word;
  const key = word ? await keyFrom(word) : await drawer('readonly', (d) => d.get('key')).catch(() => null);
  word = null;
  if (!key) return;

  // Parts whose name comes from their content never change. They stay on this device, still locked, so the next visit is light.
  const kept = await Promise.resolve().then(() => caches.open('parts')).catch(() => null);
  let come = 0;
  let whole = 0;

  async function load(name, fresh, count) {
    const here = !fresh && kept && await kept.match(name).catch(() => null);
    // What must be fresh gets a new address each time: a tab that comes back after a restart is shown the browser's old copy otherwise.
    const answer = here || await fetch(fresh ? `${name}?${Date.now()}` : name, { cache: fresh ? 'no-store' : 'default' });
    if (!answer.ok) throw new Error('missing');
    if (here || !count) return { box: new Uint8Array(await answer.arrayBuffer()), here };
    whole += Number(answer.headers.get('Content-Length')) || 0;
    const pieces = [];
    for (const reader = answer.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      come += value.length;
      if (whole) say(`Opening… ${Math.min(99, Math.round(100 * come / whole))}%`);
    }
    return { box: new Uint8Array(await new Blob(pieces).arrayBuffer()), here };
  }

  async function unlock(name, { fresh = false, count = false } = {}) {
    const { box, here } = await load(name, fresh, count);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: bytes(name) }, key, box.subarray(12)));
    if (!here && !fresh && kept) kept.put(name, new Response(box)).catch(() => {}); // only what opened well
    return plain.subarray(4, 4 + new DataView(plain.buffer).getUint32(0));
  }
  const open = async (name, how) => new Response(new Blob([await unlock(name, how)]).stream().pipeThrough(new DecompressionStream('gzip'))).json();

  let list;
  try {
    list = await open('i.bin', { fresh: true });
  } catch (error) {
    if (error.name === 'OperationError') { // the wrong key
      if (fromDrawer) drawer('readwrite', (d) => d.delete('key')).catch(() => {});
      return;
    }
    return say('No connection. Try again in a moment.');
  }
  drawer('readwrite', (d) => d.put(key, 'key')).then(() => localStorage.removeItem(place)).catch(() => {}); // not kept: the full link is needed each time
  if (list.shell !== SHELL && !sessionStorage.getItem('again')) { // this file is a few minutes older than the content
    sessionStorage.setItem('again', '1');
    await Promise.all(['./', 's.js'].map((name) => fetch(name, { cache: 'reload' }))).catch(() => {});
    return location.reload();
  }
  sessionStorage.removeItem('again');
  say('Opening…');

  let app, data;
  for (let turn = 1; !data; turn++) {
    try {
      come = whole = 0;
      [app, data] = await Promise.all([open(list.app, { count: true }), open(list.data, { count: true })]);
    } catch { // a bad line, or a new version is just taking over
      if (turn === 8) return say('Something is missing. Reload the page in a few minutes.');
      await new Promise((r) => setTimeout(r, 4000));
      list = await open('i.bin', { fresh: true }).catch(() => list);
    }
  }

  // Pictures and clips: each is a file of its own, and is loaded only when the page asks for it.
  const names = await crypto.subtle.importKey('raw', Uint8Array.from(atob(list.names), (c) => c.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  async function file(address) {
    const mark = new Uint8Array(await crypto.subtle.sign('HMAC', names, bytes(address)));
    const name = `d/${Array.from(mark.subarray(0, 16), (n) => n.toString(16).padStart(2, '0')).join('')}.bin`;
    return new Blob([await unlock(name)], { type: address.endsWith('.mp4') ? 'video/mp4' : 'image/webp' });
  }

  window.__COPY_FROM = list.when;

  // What lies below play/ is opened by a worker (w.js), because those are whole pages of their own. The page waits for this answer.
  window.__PLAY = (async () => {
    if (!navigator.serviceWorker) return false; // a private window in some browsers
    const come = await navigator.serviceWorker.register('w.js', { scope: './play/' });
    const one = come.installing || come.waiting;
    if (!come.active && one) await new Promise((done) => one.addEventListener('statechange', () => one.state === 'activated' && done()));
    return true;
  })().catch(() => false);

  const real = window.fetch.bind(window);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ETag: list.data, 'X-Checked-At': String(list.at) } });
  window.fetch = async (what, how) => {
    const url = String(what instanceof Request ? what.url : what);
    if (!url.startsWith('/api/')) return real(what, how);
    const address = url.split('?')[0];
    if (how && how.method && how.method !== 'GET') return reply({ error: 'This is a copy to read. Changes are made at home.' }, 403);
    if (/^\/api\/(pic|branches)\/[0-9a-f]+\.(webp|mp4)$/.test(address)) {
      const body = await file(address).catch(() => null);
      return body ? new Response(body, { headers: { 'Content-Type': body.type } }) : reply({ error: 'This does not load now.' }, 504);
    }
    const found = data[address];
    return found ? reply(found) : reply({ error: 'This is not in the copy.' }, 404);
  };

  document.title = list.title;
  const style = document.createElement('style');
  style.textContent = app.css;
  document.head.append(style);
  document.getElementById('say').remove();
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  const script = document.createElement('script');
  script.src = URL.createObjectURL(new Blob([app.js], { type: 'text/javascript' }));
  document.body.append(script);

  // Older versions of the pages and their data are not needed any more. Pictures may stay, up to a limit.
  function tidy() {
    if (!kept) return;
    try {
      const now = new Set([list.app, list.data].map((name) => new URL(name, location.href).href));
      const old = JSON.parse(localStorage.getItem('parts') || '[]').filter((url) => !now.has(url));
      old.forEach((url) => kept.delete(url));
      localStorage.setItem('parts', JSON.stringify([...now]));
      kept.keys().then((all) => all.length > 1500 && all.slice(0, all.length - 1000).forEach((one) => now.has(one.url) || kept.delete(one))).catch(() => {});
    } catch { /* this browser keeps nothing, so there is nothing to tidy */ }
  }
  tidy();

  // A page that stays open follows the newest copy: new facts come in by themselves, new pages at the next calm moment (src/newest.ts).
  setInterval(async () => {
    if (document.hidden || window.__NEWER) return;
    const next = await open('i.bin', { fresh: true }).catch(() => null);
    if (!next || (next.app === list.app && next.data === list.data)) return;
    if (next.app !== list.app || next.names !== list.names || next.shell !== SHELL) { window.__NEWER = true; return; }
    const facts = await open(next.data).catch(() => null);
    if (facts) { data = facts; list = next; window.__COPY_FROM = next.when; tidy(); }
  }, 4 * 60000);

  // Somebody comes back to a page that was left open: show the newest copy.
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) left = Date.now();
    else if (left && Date.now() - left > 15 * 60000) location.reload();
  });
})();
