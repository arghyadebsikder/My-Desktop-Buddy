// One settings window with a tab per module, rendered from each module's settingsSchema.
const { ipcMain, app, BrowserWindow } = require('electron');
const path = require('path');
const store = require('./settings');
const modules = require('./modules');
const theme = require('./theme');
const taskbar = require('./taskbar');

let win = null;
let coreDef = null;

function tabs() {
  // The Features list is filled in here, because it depends on which modules exist on disk.
  const features = modules.features();
  const schema = coreDef.settingsSchema.map(f => (f.type === 'features' ? { ...f, items: features } : f));
  const list = [{ id: 'core', name: 'General', icon: 'gear', schema, values: store.settings.get('core') }];
  const order = store.settings.get('core').order;
  const mods = modules.loaded.slice().sort((a, b) => taskbar.rank(order, a.mod.id, a.mod.order) - taskbar.rank(order, b.mod.id, b.mod.order));
  for (const { mod } of mods) {
    if (mod.settingsSchema && mod.settingsSchema.length) {
      list.push({ id: mod.id, name: mod.name || mod.id, icon: mod.icon || '', schema: mod.settingsSchema, values: store.settings.get(mod.id) });
    }
  }
  return list;
}

function open(tab) {
  if (win && !win.isDestroyed()) {
    if (tab) win.webContents.send('core:selectTab', tab);
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    return win;
  }
  const dark = theme.current() === 'dark';
  win = modules.makeWindow({
    html: path.join(__dirname, 'settings-window', 'settings.html'),
    query: tab ? { tab } : undefined,
    width: 860, height: 640, minWidth: 640, minHeight: 460,
    title: 'My Desktop Buddy settings',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: dark ? '#14181c' : '#f3f5f7',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#d8e2ea' : '#1b2430', height: 40 },
    autoHideMenuBar: true,
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  return win;
}

module.exports = {
  open,
  init(core) {
    coreDef = core;
    ipcMain.handle('core:getTabs', () => tabs());
    let selfWrite = false;
    ipcMain.handle('core:setSetting', (_e, id, key, value) => {
      selfWrite = true;
      try { return store.settings.set(id, { [key]: value }); } finally { selfWrite = false; }
    });
    store.settings.on('change', () => {
      if (!selfWrite && win && !win.isDestroyed()) win.webContents.send('core:settingsChanged');
    });
    ipcMain.handle('core:resetModule', (_e, id) => {
      const def = id === 'core' ? coreDef.defaults : (modules.loaded.find(l => l.mod.id === id) || {}).mod?.defaults;
      if (def) store.settings.set(id, { ...def });
      return store.settings.get(id);
    });
    // Widget look (Settings > General > Features > Customize, and Ctrl+drag on a widget).
    const saveStyle = (id, patch) => {
      const all = { ...(store.settings.get('core').widgetStyle || {}) };
      all[id] = { ...(all[id] || {}), ...patch };
      store.settings.set('core', { widgetStyle: all });
    };
    taskbar.hooks.saveStyle = saveStyle;
    ipcMain.handle('core:resetWidgetStyle', (_e, id) => {
      const all = { ...(store.settings.get('core').widgetStyle || {}) };
      delete all[id]; delete all[id + '@desktop'];
      store.settings.set('core', { widgetStyle: all });
      return store.settings.get('core').widgetStyle;
    });
    ipcMain.handle('core:snapDesktopWidget', (_e, id, corner) => taskbar.snapDesktop(id, corner));
    ipcMain.handle('core:info', () => ({ version: app.getVersion(), userData: app.getPath('userData') }));
    theme.on('change', t => {
      if (win && !win.isDestroyed()) {
        win.setBackgroundColor(t === 'dark' ? '#14181c' : '#f3f5f7');
        try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: t === 'dark' ? '#d8e2ea' : '#1b2430', height: 40 }); } catch {}
      }
    });
  },
};
