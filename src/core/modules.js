// Discovers src/modules/<id>/index.js and gives each one a namespaced context.
const { BrowserWindow, ipcMain, app } = require('electron');
const fs = require('fs');
const path = require('path');
const store = require('./settings');
const taskbar = require('./taskbar');
const theme = require('./theme');

const PRELOAD = path.join(__dirname, 'preload.js');
const loaded = []; // { mod, ctx }
const hooks = { openSettings: () => {}, trayItems: [] };

function baseWebPrefs(extra = {}) {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    backgroundThrottling: false,
    autoplayPolicy: 'no-user-gesture-required',
    ...extra,
    preload: PRELOAD,
    additionalArguments: [`--sk-theme=${theme.current()}`, ...((extra && extra.additionalArguments) || [])],
  };
}

function makeWindow(opts = {}) {
  const { html, query, webPreferences, ...rest } = opts;
  const win = new BrowserWindow({ show: false, backgroundColor: '#00000000', ...rest, webPreferences: baseWebPrefs(webPreferences) });
  if (html) win.loadFile(html, query ? { query } : undefined);
  if (process.argv.includes('--dev')) {
    win.webContents.on('console-message', e => console.log(`[renderer ${path.basename(html || '')}]`, e.message));
  }
  return win;
}

function createContext(mod) {
  const id = mod.id;
  const ch = name => `${id}:${name}`;
  const settingsApi = {
    get: () => store.settings.get(id),
    set: patch => store.settings.set(id, patch),
    onChange: cb => store.settings.on('change', (mid, all, keys) => { if (mid === id) cb(all, keys); }),
  };
  const stateApi = {
    get: () => store.state.get(id),
    set: patch => store.state.set(id, patch),
  };
  let widget = null;
  const ctx = {
    id,
    log: (...a) => console.log(`[${id}]`, ...a),
    settings: settingsApi,
    state: stateApi,
    paths: { userData: app.getPath('userData'), module: path.join(__dirname, '..', 'modules', id) },
    theme: () => theme.current(),
    onTheme: cb => theme.on('change', cb),
    taskbar: { getRect: () => taskbar.getRect(), isBusy: () => taskbar.isBusy(), userState: () => taskbar.userState() },
    createWindow: opts => makeWindow(opts),
    createWidget({ width = 100, html, query, ...rest } = {}) {
      const win = makeWindow({
        html, query,
        width, height: 48,
        frame: false, transparent: true, resizable: false, movable: false,
        minimizable: false, maximizable: false, fullscreenable: false,
        skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false,
        ...rest,
      });
      win.setAlwaysOnTop(true, 'screen-saver');
      const entry = { id, order: mod.order || 100, width, win, visible: true, bounds: null };
      win.once('ready-to-show', () => { taskbar.layout(); win.showInactive(); });
      taskbar.add(entry);
      widget = {
        win,
        setWidth(px) { entry.width = Math.max(16, Math.round(px)); taskbar.layout(); },
        show() { entry.visible = true; taskbar.layout(); win.showInactive(); },
        hide() { entry.visible = false; win.hide(); taskbar.layout(); },
        bounds: () => entry.bounds || win.getBounds(),
      };
      return widget;
    },
    widgetBounds: () => (widget ? widget.bounds() : null),
    ipc: {
      handle: (name, fn) => ipcMain.handle(ch(name), (e, ...a) => fn(...a, e)),
      on: (name, fn) => ipcMain.on(ch(name), (e, ...a) => fn(...a, e)),
    },
    send: (win, name, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch(name), data); },
    broadcast: (name, data) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(ch(name), data);
    },
    tray: { addItems: items => hooks.trayItems.push({ id, items }) },
    openSettings: moduleId => hooks.openSettings(moduleId || id),
  };
  return ctx;
}

module.exports = {
  hooks,
  loaded,
  makeWindow,
  loadAll() {
    const root = path.join(__dirname, '..', 'modules');
    const dirs = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()) : [];
    const mods = [];
    for (const d of dirs) {
      const file = path.join(root, d.name, 'index.js');
      if (!fs.existsSync(file)) continue;
      try {
        const mod = require(file);
        if (!mod.id) mod.id = d.name;
        mods.push(mod);
      } catch (e) { console.error(`[core] failed to load module ${d.name}`, e); }
    }
    mods.sort((a, b) => (a.order || 100) - (b.order || 100));
    for (const mod of mods) {
      store.settings.ns(mod.id, mod.defaults || {});
      const ctx = createContext(mod);
      loaded.push({ mod, ctx });
      try { mod.init && mod.init(ctx); console.log(`[core] module ready: ${mod.id}`); }
      catch (e) { console.error(`[core] module ${mod.id} crashed during init`, e); }
    }
    return loaded;
  },
  disposeAll() { for (const { mod } of loaded) { try { mod.dispose && mod.dispose(); } catch {} } },
};
