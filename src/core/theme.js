// Works out whether the Windows taskbar is dark or light (taskbar follows the *system* mode, not the app mode).
const { nativeTheme, BrowserWindow } = require('electron');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');

const theme = new EventEmitter();
let detected = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
let override = 'auto';

function readRegistry() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise(res => {
    execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'SystemUsesLightTheme'],
      { windowsHide: true }, (err, out) => {
        if (err) return res(null);
        const m = /SystemUsesLightTheme\s+REG_DWORD\s+0x(\d+)/i.exec(out);
        res(m ? (parseInt(m[1], 16) ? 'light' : 'dark') : null);
      });
  });
}

async function refresh() {
  const reg = await readRegistry();
  const prev = theme.current();
  detected = reg || (nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  if (theme.current() !== prev) broadcast();
}

function broadcast() {
  const t = theme.current();
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('core:theme', t);
  theme.emit('change', t);
}

theme.current = () => (override === 'auto' ? detected : override);
theme.setOverride = v => { const prev = theme.current(); override = v || 'auto'; if (prev !== theme.current()) broadcast(); };
theme.init = () => {
  nativeTheme.on('updated', refresh);
  setInterval(refresh, 60_000);
  return refresh();
};
module.exports = theme;
