'use strict';
// Everything below play/ lies here locked, file by file. This worker opens each file on this device at the moment a page asks for it.
// The key is the one that s.js keeps in this browser. It opens files and can never be read out. Without it there is only "Locked."
const HOME = new URL('./', self.location).pathname;
const BELOW = `${HOME}play/`;
const bytes = (text) => new TextEncoder().encode(text);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const theKey = () => new Promise((done, fail) => {
  const ask = indexedDB.open(`k:${HOME}`, 1);
  ask.onupgradeneeded = () => ask.result.createObjectStore('key');
  ask.onerror = () => fail(ask.error);
  ask.onsuccess = () => {
    const got = ask.result.transaction('key').objectStore('key').get('key');
    got.onsuccess = () => { ask.result.close(); done(got.result ?? null); };
    got.onerror = () => { ask.result.close(); fail(got.error); };
  };
});

async function open(name, box, key) {
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: bytes(name) }, key, box.subarray(12)));
  return plain.subarray(4, 4 + new DataView(plain.buffer).getUint32(0));
}
const unpacked = (plain) => new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
const words = async (name, box, key) => new Response(unpacked(await open(name, box, key))).json();

// At most eight files at once: a game asks for a hundred, and on a slow line they would push each other out.
let busy = 0;
const line = [];
const myTurn = () => (busy < 8 ? (busy++, Promise.resolve()) : new Promise((go) => line.push(go)));
const nextOne = () => { const go = line.shift(); if (go) go(); else busy--; };
async function carry(name) {
  await myTurn();
  try {
    for (let turn = 0; ; turn++) { // a bad line, or a new version is just taking over
      const answer = await fetch(HOME + name, { signal: AbortSignal.timeout(40000) }).catch(() => null);
      const box = answer?.ok ? await answer.arrayBuffer().catch(() => null) : null;
      if (box) return new Uint8Array(box);
      if (turn === 7) throw new Error('missing');
      await new Promise((r) => setTimeout(r, Math.min(5000, 500 * 2 ** turn)));
    }
  } finally { nextOne(); }
}

// A file whose name comes from its content never changes, so it stays on this device, still locked.
async function part(name, key) {
  const kept = await caches.open('play').catch(() => null);
  const here = kept && await kept.match(name).catch(() => null);
  if (here) return open(name, new Uint8Array(await here.arrayBuffer()), key);
  const box = await carry(name);
  const plain = await open(name, box, key);
  if (kept) kept.put(name, new Response(box)).catch(() => {}); // only what opened well
  return plain;
}

let list = null; // address below play/ -> [locked file, kind, packed or not]
let looked = 0;
async function contents(key, fresh) {
  if (list && !(fresh && Date.now() - looked > 60000)) return list;
  const kept = await caches.open('play').catch(() => null);
  let name = '';
  try {
    const box = new Uint8Array(await (await fetch(`${HOME}i.bin?${Date.now()}`, { cache: 'no-store' })).arrayBuffer());
    name = (await words('i.bin', box, key)).play;
  } catch (error) {
    if (error.name === 'OperationError') throw error; // the wrong key
    if (list) return list;
    name = await (await kept?.match('last'))?.text() ?? ''; // no line: what was here the last time still works
  }
  if (!name) throw new Error('missing');
  const next = JSON.parse(await new Response(unpacked(await part(name, key))).text());
  if (kept && next) {
    kept.put('last', new Response(name)).catch(() => {});
    const now = new Set([name, ...Object.values(next).map((one) => one[0])].map((n) => HOME + n));
    kept.keys().then((all) => all.forEach((one) => { const at = new URL(one.url).pathname; if (at.startsWith(`${HOME}d/`) && !now.has(at)) kept.delete(one); })).catch(() => {});
  }
  list = next;
  looked = Date.now();
  return list;
}

const RULES = "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'";
const say = (text, status) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Locked</title><p style="font:16px/1.5 system-ui,sans-serif;padding:3rem 1.5rem;margin:0">${text}</p></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': RULES } });

async function answer(request, address) {
  const page = request.mode === 'navigate';
  const key = await theKey().catch(() => null);
  if (!key) return page ? say('Locked. Open the page with your link first, then this one works too.', 403) : new Response('', { status: 403 });
  try {
    const place = address.endsWith('/') || !address ? `${address}index.html` : address;
    const found = (await contents(key, page))[place];
    if (!found) return page ? say('This is not here.', 404) : new Response('', { status: 404 });
    const plain = await part(found[0], key);
    return new Response(found[2] ? unpacked(plain) : plain, { headers: { 'Content-Type': found[1], 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(found[1].startsWith('text/html') ? { 'Content-Security-Policy': RULES } : {}) } });
  } catch (error) {
    if (error.name === 'OperationError') return page ? say('Locked.', 403) : new Response('', { status: 403 });
    return page ? say('No connection. Try again in a moment.', 503) : new Response('', { status: 503 });
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BELOW) || event.request.method !== 'GET') return;
  event.respondWith(answer(event.request, decodeURIComponent(url.pathname.slice(BELOW.length))));
});
