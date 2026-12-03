const { app, ipcMain, powerMonitor } = require('electron');
const fs = require('fs');
const path = require('path');

const APP_NAME = 'My Desktop Buddy';
const APP_ID = 'com.arghya.mydesktopbuddy';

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
app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const store = require('./core/settings');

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
  },
  settingsSchema: [
    { type: 'section', label: 'Features' },
    { type: 'features', help: 'Turn off what you do not need: a feature that is off does not run at all. Drag the grip (or use the arrows) to set the order of the widgets on the taskbar.' },
    { type: 'section', label: 'Startup' },
    { key: 'autoStart', type: 'boolean', label: 'Start My Desktop Buddy when I sign in to Windows' },
    { type: 'section', label: 'Taskbar widgets' },
    { key: 'taskbarLocked', type: 'boolean', label: 'Lock the order of taskbar widgets', help: 'Drag a widget along the taskbar to rearrange them, or change the order in Features above. Lock it so a click never moves one.' },
    { type: 'section', label: 'Desktop widgets' },
    { key: 'desktopLocked', type: 'boolean', label: 'Lock desktop widgets in place', help: 'Drag a desktop widget to move it. Lock them so a click never moves one by accident.' },
    { type: 'action', label: 'Put all desktop widgets back in the top-right corner', button: 'Reset positions', action: 'resetDesktopPositions' },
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

  app.on('second-instance', () => settingsWindow.open());
  powerMonitor.on('resume', () => setTimeout(() => taskbar.layout(), 1500));
  if (!app.isPackaged && !process.argv.includes('--hidden') && process.argv.includes('--settings')) settingsWindow.open();
});

app.on('before-quit', () => {
  try { require('./core/modules').disposeAll(); } catch {}
  store.flushAll();
});
