const { app, ipcMain, powerMonitor, shell, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const safeio = require('./core/safeio');

const APP_NAME = 'My Desktop Buddy';
const APP_ID = 'com.arghya.mydesktopbuddy';

// Everything the app remembers lives in %APPDATA%\My Desktop Buddy, outside the install folder, so an
// update or reinstall never touches it. Pinned here so it can never move if the app's name changes.
app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));

// The app used to be called Sidekick and kept its data in %APPDATA%\Sidekick. The first time
// My Desktop Buddy starts, copy that over (settings, water log, usage history, claude.ai sign-in).
// The old folder is left in place as a backup.
function migrateFromSidekick() {
  try {
    const oldDir = path.join(app.getPath('appData'), 'Sidekick');
    const newDir = app.getPath('userData');
    if (!fs.existsSync(oldDir) || fs.existsSync(path.join(newDir, 'settings.json'))) return;
    const skip = new Set(['lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'Cache', 'Code Cache',
      'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'blob_storage', 'Shared Dictionary']);
    const copy = (from, to) => {
      for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
        if (skip.has(ent.name)) continue;
        const a = path.join(from, ent.name), b = path.join(to, ent.name);
        try {
          if (ent.isDirectory()) { fs.mkdirSync(b, { recursive: true }); copy(a, b); }
          else if (!fs.existsSync(b)) fs.copyFileSync(a, b);
        } catch (e) { console.warn('[migrate] skipped', a, e.message); }
      }
    };
    fs.mkdirSync(newDir, { recursive: true });
    copy(oldDir, newDir);
    console.log('[migrate] copied data from', oldDir);
  } catch (e) { console.error('[migrate] failed', e); }
}
migrateFromSidekick();

// Keep the shell tidy on Windows: one instance, a stable id for notifications.
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
if (process.argv.includes('--quit')) app.exit(0); // asked to close a running copy, but none is running
app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const store = require('./core/settings');

// Writes everything that is still waiting in memory to the disk. Safe to call any number of times.
function flushEverything(why) {
  try { require('./core/modules').flushAll(); } catch (e) { console.error('[flush] modules', e); }
  try { store.flushAll(); } catch (e) { console.error('[flush] stores', e); }
  if (why) console.log('[flush]', why);
}
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  try { process.on(sig, () => { flushEverything(sig); app.exit(0); }); } catch { /* not on every platform */ }
}
process.on('uncaughtException', (e) => {
  console.error('[main] uncaught', e);
  try { safeio.logLine(app.getPath('userData'), `uncaught exception: ${e && e.stack || e}`); } catch { /* ignore */ }
  flushEverything();
});
// Windows tells every window when the user shuts down, restarts or signs out: save before it kills us.
app.on('browser-window-created', (_e, win) => { try { win.on('session-end', () => flushEverything('session-end')); } catch { /* ignore */ } });

const core = {
  id: 'core',
  defaults: {
    autoStart: true,
    taskbarTheme: 'auto',
    offsetX: 12,
    widgetGap: 4,
    taskbarHeight: 0,
    taskbarEdge: 'auto',
    keepOnTop: true,
    hideInFullscreen: true,
    features: {},          // { [moduleId]: { enabled: bool, place: 'taskbar' | 'desktop' } }
    desktopLocked: false,
    taskbarLocked: false,
    order: [],             // feature ids, left to right on the taskbar
    widgetStyle: {},       // per-widget size and look (see core/widget-style.js)
  },
  settingsSchema: [
    { type: 'section', label: 'Features' },
    { type: 'features', help: 'Turn off what you do not need: a feature that is off does not run at all. Choose Taskbar, Desktop or Both: with Both, a small round icon sits on the taskbar and the full widget on the desktop. Drag the grip (or use the arrows) to set the order of the widgets on the taskbar.' },
    { type: 'section', label: 'Startup' },
    { key: 'autoStart', type: 'boolean', label: 'Start My Desktop Buddy when I sign in to Windows' },
    { type: 'section', label: 'Taskbar widgets' },
    { key: 'taskbarLocked', type: 'boolean', label: 'Lock the order of taskbar widgets', help: 'Drag a widget along the taskbar to rearrange them, or change the order in Features above. Lock it so a click never moves one.' },
    { type: 'section', label: 'Desktop widgets' },
    { key: 'desktopLocked', type: 'boolean', label: 'Lock desktop widgets in place', help: 'Drag a desktop widget to move it. Lock them so a click never moves one by accident.' },
    { type: 'action', label: 'Put all desktop widgets back in the top-right corner', button: 'Reset positions', action: 'resetDesktopPositions' },
    { type: 'action', label: 'Checks that hovering, Show desktop and dragging can talk to Windows. Useful if something does not react.', button: 'Check Windows features', action: 'windowsCheck' },
    { type: 'section', label: 'Your data' },
    { type: 'action', label: 'Settings, water log and history are kept in your user folder and are never deleted by updates or by uninstalling. They are saved every few seconds, when the PC locks or sleeps, and when Windows shuts down.', button: 'Open data folder', action: 'openDataFolder' },
    { type: 'action', label: 'Make an extra copy of everything right now', button: 'Back up now', action: 'backupNow' },
    { type: 'section', label: 'Taskbar' },
    { key: 'taskbarTheme', type: 'select', label: 'Widget colors', options: [
      { value: 'auto', label: 'Match the taskbar' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }] },
    { key: 'offsetX', type: 'number', label: 'Distance from the left edge', min: 0, max: 1600, step: 2, unit: 'px', help: 'Move widgets right if they cover the Start or Widgets button.' },
    { key: 'widgetGap', type: 'number', label: 'Space between widgets', min: 0, max: 40, unit: 'px' },
    { key: 'taskbarEdge', type: 'select', label: 'Taskbar position', options: [
      { value: 'auto', label: 'Detect automatically' }, { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }] },
    { key: 'taskbarHeight', type: 'number', label: 'Taskbar height', min: 0, max: 120, unit: 'px', help: '0 detects it automatically.' },
    { key: 'keepOnTop', type: 'boolean', label: 'Keep widgets above the taskbar' },
    { key: 'hideInFullscreen', type: 'boolean', label: 'Hide widgets while a fullscreen app or game is running' },
  ],
};

app.on('window-all-closed', () => { /* stay alive in the tray */ });

app.whenReady().then(async () => {
  store.init();
  store.settings.ns('core', core.defaults);

  const theme = require('./core/theme');
  const taskbar = require('./core/taskbar');
  const modules = require('./core/modules');
  const tray = require('./core/tray');
  const settingsWindow = require('./core/settings-window');

  theme.setOverride(store.settings.get('core').taskbarTheme);
  await theme.init();
  taskbar.setCore(store.settings.get('core'));
  settingsWindow.init(core);
  modules.hooks.openSettings = tab => settingsWindow.open(tab);
  taskbar.hooks.saveOrder = order => store.settings.set('core', { order });

  // A tiny invisible window so the app always hears about a shutdown, even with every feature off.
  try { const guard = new BrowserWindow({ show: false, width: 1, height: 1, skipTaskbar: true, focusable: false }); guard.on('session-end', () => flushEverything('session-end')); } catch { /* ignore */ }
  modules.hooks.flushAll = flushEverything;
  for (const ev of ['suspend', 'lock-screen', 'shutdown']) { try { powerMonitor.on(ev, () => flushEverything(ev)); } catch { /* not on every platform */ } }
  setInterval(() => flushEverything(), 30_000).unref?.();
  try { safeio.pruneFolders(app.getPath('userData'), 'pre-install-', 20); safeio.pruneFolders(app.getPath('userData'), 'manual-', 50); } catch { /* ignore */ }
  ipcMain.handle('core:windowsCheck', () => {
    const st = require('./core/native').status();
    if (!st.available) return `Not working: ${st.error || 'Windows helper missing'}`;
    const bits = [`Working. Desktop showing: ${st.showing === null ? 'unknown' : st.showing ? 'yes' : 'no'}`, `front window: ${st.front || 'unknown'}`, `desktop window: ${st.host ? 'found' : 'not found'}`];
    bits.push(`Windows state: ${st.rawState === null || st.rawState === undefined ? 'unknown' : st.rawState} (${st.fullscreen ? 'a full-screen window is in front' : 'no full-screen window'}), now treated as ${require('./core/native').userState()}`);
    try { bits.push(`widgets: ${taskbar.debugLines().join(' | ')}`); } catch { /* ignore */ }
    if (st.bindErrors.length) bits.push(`problems: ${st.bindErrors.join('; ')}`);
    if (st.testError) bits.push(`test error: ${st.testError}`);
    return bits.join(', ');
  });
  ipcMain.handle('core:openDataFolder', () => { flushEverything(); shell.openPath(app.getPath('userData')); return 'Opened'; });
  ipcMain.handle('core:backupNow', () => {
    flushEverything();
    const d = new Date(), p = n => String(n).padStart(2, '0');
    const r = safeio.backupFolder(app.getPath('userData'), `manual-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`);
    shell.openPath(r.dest);
    return `Saved ${r.count} files`;
  });

  const applyAutoStart = on => {
    if (!app.isPackaged) return; // never register the dev electron.exe
    app.setLoginItemSettings({ openAtLogin: !!on, name: APP_NAME, path: process.execPath, args: ['--hidden'] });
    // Clean up the startup entry the app wrote back when it was called Sidekick.
    try { app.setLoginItemSettings({ openAtLogin: false, name: 'com.arghya.sidekick' }); } catch {}
  };
  applyAutoStart(store.settings.get('core').autoStart);

  store.settings.on('change', (id, all, keys) => {
    if (id !== 'core') return;
    if (keys.includes('autoStart')) applyAutoStart(all.autoStart);
    if (keys.includes('taskbarTheme')) theme.setOverride(all.taskbarTheme);
    taskbar.setCore(all);
    if (keys.includes('features')) modules.applyFeatures();
  });
  ipcMain.handle('core:resetDesktopPositions', () => { taskbar.resetDesktopPositions(); return 'Desktop widgets moved back'; });

  modules.loadAll();
  tray.init(tab => settingsWindow.open(tab));
  taskbar.start();

  // The installer runs "My Desktop Buddy.exe --quit" so the app saves everything and closes itself.
  app.on('second-instance', (_e, argv) => {
    if (argv && argv.includes('--quit')) { flushEverything('quit requested'); app.quit(); return; }
    settingsWindow.open();
  });
  powerMonitor.on('resume', () => setTimeout(() => taskbar.layout(), 1500));
  if (!app.isPackaged && !process.argv.includes('--hidden') && process.argv.includes('--settings')) settingsWindow.open();
});

app.on('before-quit', () => {
  try { require('./core/modules').disposeAll(); } catch {}
  flushEverything('before-quit');
});
app.on('will-quit', () => flushEverything('will-quit'));
