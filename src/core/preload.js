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
