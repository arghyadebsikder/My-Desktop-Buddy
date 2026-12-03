const { app, ipcMain, powerMonitor } = require('electron');
const path = require('path');

// Keep the shell tidy on Windows: one instance, a stable id for notifications.
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('com.arghya.sidekick');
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
  },
  settingsSchema: [
    { type: 'section', label: 'Startup' },
    { key: 'autoStart', type: 'boolean', label: 'Start Sidekick when I sign in to Windows' },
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

  const applyAutoStart = on => {
    if (!app.isPackaged) return; // never register the dev electron.exe
    app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: ['--hidden'] });
  };
  applyAutoStart(store.settings.get('core').autoStart);

  store.settings.on('change', (id, all, keys) => {
    if (id !== 'core') return;
    if (keys.includes('autoStart')) applyAutoStart(all.autoStart);
    if (keys.includes('taskbarTheme')) theme.setOverride(all.taskbarTheme);
    taskbar.setCore(all);
  });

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
