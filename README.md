# paper-lantern

A small static page. Its content is encrypted, and only people who have the full link can open it.

- `index.html` and `s.js` are the empty shell, `w.js` and `p.js` do the same for the pages below `play/`.
- Everything else is ciphertext: AES-256-GCM, unlocked in the browser with WebCrypto.
- The key is never stored here and is never sent to any server.

Nothing to install, nothing to see without the link.
