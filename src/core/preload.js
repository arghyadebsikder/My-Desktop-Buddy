// Shared, minimal bridge for every renderer. Channels are "<module>:<name>".
const { contextBridge, ipcRenderer } = require('electron');

const args = Object.fromEntries(
  process.argv.filter(a => a.startsWith('--sk-')).map(a => {
    const [k, v] = a.slice(5).split('=');
    return [k, decodeURIComponent(v || '')];
  })
);

contextBridge.exposeInMainWorld('app', {
  theme: args.theme || 'dark',
  platform: process.platform,
  invoke: (ch, ...a) => ipcRenderer.invoke(ch, ...a),
  send: (ch, ...a) => ipcRenderer.send(ch, ...a),
  on: (ch, cb) => {
    const fn = (_e, ...a) => cb(...a);
    ipcRenderer.on(ch, fn);
    return () => ipcRenderer.removeListener(ch, fn);
  },
});

// Desktop widgets can be dragged; the click that ends a drag must not open anything.
let dragging = false, suppressUntil = 0;
ipcRenderer.on('core:drag', (_e, on) => { dragging = !!on; if (!on) suppressUntil = Date.now() + 400; });

// Lets core deliver a widget click once, even if the native watcher also saw it.
window.addEventListener('click', e => {
  if (dragging || Date.now() < suppressUntil) { e.stopImmediatePropagation(); e.preventDefault(); return; }
  if (e.button === 0) ipcRenderer.send('core:domClick');
}, true);
