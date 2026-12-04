// Discovers src/modules/<id>/index.js and gives each one a namespaced context.
// Every module is a "feature" the user can turn on or off in Settings > General, and its widget can
// sit on the taskbar or on the desktop. Turning a feature off disposes it and cleans up everything
// it registered through its context, so it can be turned back on later without a restart.
const { BrowserWindow, ipcMain, app, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const store = require('./settings');
const taskbar = require('./taskbar');
const theme = require('./theme');

const PRELOAD = path.join(__dirname, 'preload.js');
const ROOT = path.join(__dirname, '..', 'modules');
const registry = []; // { id, name, description, order, dir, file, mod, ctx, res, active }
const loaded = [];   // { mod, ctx } for the features that are running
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

// { enabled, place } for a feature, from the core settings.
function featureConf(id) {
  const f = ((store.settings.get('core').features) || {})[id] || {};
  return { enabled: f.enabled !== false, place: f.place === 'desktop' ? 'desktop' : f.place === 'both' ? 'both' : 'taskbar' };
}

function createContext(mod, res) {
  const id = mod.id;
  const ch = name => `${id}:${name}`;
  const track = win => { res.windows.add(win); win.on('closed', () => res.windows.delete(win)); return win; };
  const settingsApi = {
    get: () => store.settings.get(id),
    set: patch => store.settings.set(id, patch),
    onChange: cb => {
      const fn = (mid, all, keys) => { if (mid === id) cb(all, keys); };
      store.settings.on('change', fn); res.storeCbs.push(fn);
    },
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
    paths: { userData: app.getPath('userData'), module: path.join(ROOT, id) },
    theme: () => theme.current(),
    onTheme: cb => { theme.on('change', cb); res.themeCbs.push(cb); },
    taskbar: { setOverlay: on => taskbar.setOverlay(id, !!on), getRect: () => taskbar.getRect(), startX: () => taskbar.startX(), isBusy: () => taskbar.isBusy(), userState: () => taskbar.userState() },
    createWindow: opts => track(makeWindow(opts)),
    // One widget per feature. When the feature's place is 'both' there are two windows showing the
    // same page, one on the taskbar and one on the desktop; the module still sees a single handle:
    // ctx.send(widget.win, ...) reaches both, the callbacks fire for both, and bounds()/place()/
    // popupBounds() describe the copy the user last pointed at.
    createWidget({ width = 100, html, query, ...rest } = {}) {
      const group = { id, entries: [], active: null, width, visible: true, hoverCbs: [], clickCbs: [], placeCbs: [], dragCbs: [] };
      const spawn = place => {
        const win = track(makeWindow({
          html, query,
          width, height: 48,
          frame: false, transparent: true, resizable: false, movable: false,
          minimizable: false, maximizable: false, fullscreenable: false,
          skipTaskbar: true, alwaysOnTop: place === 'taskbar', focusable: false, hasShadow: false,
          ...rest,
        }));
        if (place === 'taskbar') win.setAlwaysOnTop(true, 'screen-saver');
        const entry = {
          id, order: mod.order || 100, width: group.width, win, visible: group.visible, place, bounds: null, hovered: false, group,
          hoverCbs: group.hoverCbs, clickCbs: group.clickCbs, placeCbs: group.placeCbs, dragCbs: group.dragCbs,
        };
        group.entries.push(entry);
        win.once('ready-to-show', () => taskbar.reveal(entry));
        win.on('closed', () => { const i = group.entries.indexOf(entry); if (i >= 0) group.entries.splice(i, 1); if (group.active === entry) group.active = null; });
        taskbar.add(entry);
        // The module only listens on its first window for "page loaded"; give it the same signal for a copy.
        if (group.entries.length > 1) win.webContents.on('did-finish-load', () => { try { group.entries[0].win.webContents.emit('did-finish-load'); } catch {} });
        return entry;
      };
      const first = spawn(featureConf(id).place === 'desktop' ? 'desktop' : 'taskbar');
      const live = () => group.entries.filter(e => !e.win.isDestroyed());
      const cur = () => (group.active && !group.active.win.isDestroyed() ? group.active : first);
      // 'taskbar' | 'desktop' | 'both'
      group.setPlace = place => {
        const copy = live().find(e => e !== first);
        if (place === 'both') {
          taskbar.setPlace(first, 'taskbar');
          if (!copy) { spawn('desktop'); taskbar.layout(); for (const fn of group.placeCbs) { try { fn('both'); } catch (e) { console.error(e); } } }
        } else {
          if (copy) { try { copy.win.destroy(); } catch {} for (const fn of group.placeCbs) { try { fn(place); } catch (e) { console.error(e); } } }
          taskbar.setPlace(first, place);
        }
      };
      res.group = group;
      res.widget = first;
      widget = {
        win: first.win,
        setWidth(px) { group.width = Math.max(16, Math.round(px)); for (const e of live()) e.width = group.width; taskbar.layout(); },
        show() { group.visible = true; for (const e of live()) { e.visible = true; } taskbar.layout(); for (const e of live()) { e.win.showInactive(); taskbar.reveal(e); } },
        hide() { group.visible = false; for (const e of live()) { e.visible = false; e.win.hide(); } taskbar.layout(); },
        bounds: () => cur().bounds || cur().win.getBounds(),
        // 'taskbar' or 'desktop': the copy the user last pointed at when it is on both.
        place: () => cur().place,
        // fn(place) after the user moves this widget between the taskbar and the desktop (or turns on "both").
        onPlace(fn) { group.placeCbs.push(fn); },
        // fn('start' | 'end') while the user drags a desktop widget. Hide popups on 'start'.
        onDrag(fn) { group.dragCbs.push(fn); },
        // fn(true) when the cursor enters the widget, fn(false) when it leaves. Works even when
        // the taskbar is swallowing mouse events. Renderers also get window.app.on('core:hover', on => ...).
        onHover(fn) { group.hoverCbs.push(fn); return () => { const i = group.hoverCbs.indexOf(fn); if (i >= 0) group.hoverCbs.splice(i, 1); }; },
        isHovered: () => live().some(e => e.hovered),
        // fn() on a left click. Fires from the DOM click or, when the taskbar swallows it, from the
        // native mouse-button watcher; never twice for the same press, and not after a drag.
        onClick(fn) { group.clickCbs.push(fn); return () => { const i = group.clickCbs.indexOf(fn); if (i >= 0) group.clickCbs.splice(i, 1); }; },
        // Where to put a popup of the given size so it hangs off this widget: below/above the
        // taskbar for taskbar widgets, below (or above, near the bottom of the screen) desktop widgets.
        // Returns { x, y, width, height, edge } where edge is 'top' when the popup opens downwards.
        popupBounds(pw, ph, gap = 6) {
          const entry = cur();
          const wb = entry.bounds || entry.win.getBounds();
          const wa = screen.getDisplayMatching(wb).workArea;
          const h = Math.round(Math.min(ph, wa.height - 16));
          const x = Math.min(Math.max(wa.x + 8, wb.x - 8), wa.x + wa.width - pw - 8);
          let y, edge;
          if (entry.place === 'desktop') {
            const below = wb.y + wb.height + gap;
            if (below + h <= wa.y + wa.height - 8 || wb.y - gap - h < wa.y + 8) { y = Math.min(below, wa.y + wa.height - h - 8); edge = 'top'; }
            else { y = wb.y - gap - h; edge = 'bottom'; }
          } else {
            const tb = taskbar.getRect();
            edge = tb.edge === 'bottom' ? 'bottom' : 'top';
            y = edge === 'top' ? Math.max(wa.y, tb.y + tb.height) + gap : Math.min(wa.y + wa.height, tb.y) - h - gap;
          }
          return { x: Math.round(x), y: Math.round(y), width: pw, height: h, edge };
        },
      };
      const want = featureConf(id).place;
      if (want === 'both') group.setPlace('both');
      return widget;
    },
    widgetBounds: () => (widget ? widget.bounds() : null),
    ipc: {
      handle: (name, fn) => { ipcMain.removeHandler(ch(name)); ipcMain.handle(ch(name), (e, ...a) => fn(...a, e)); res.handles.push(ch(name)); },
      on: (name, fn) => { const f = (e, ...a) => fn(...a, e); ipcMain.on(ch(name), f); res.listeners.push([ch(name), f]); },
    },
    send: (win, name, data) => {
      if (!win || win.isDestroyed()) return;
      win.webContents.send(ch(name), data);
      // A widget shown on the taskbar and the desktop: the copy gets the same message.
      const g = res.group;
      if (g && g.entries.length > 1 && g.entries[0].win === win) {
        for (const e of g.entries.slice(1)) if (!e.win.isDestroyed()) e.win.webContents.send(ch(name), data);
      }
    },
    broadcast: (name, data) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(ch(name), data);
    },
    tray: { addItems: items => { const g = { id, order: mod.order || 100, items }; hooks.trayItems.push(g); hooks.trayItems.sort((a, b) => (a.order || 100) - (b.order || 100)); res.tray.push(g); } },
    openSettings: moduleId => hooks.openSettings(moduleId || id),
  };
  return ctx;
}

ipcMain.on('core:domClick', e => {
  const entry = taskbar.entryFor(e.sender);
  if (entry) taskbar.fireClick(entry, 'dom');
});

function freshRequire(f) {
  // A feature that was turned off and on again gets a clean copy of its code and module state.
  for (const k of Object.keys(require.cache)) if (k.startsWith(f.dir + path.sep)) delete require.cache[k];
  const mod = require(f.file);
  if (!mod.id) mod.id = f.id;
  return mod;
}

function start(f) {
  if (f.active) return;
  let mod = f.mod;
  try { if (f.started) mod = f.mod = freshRequire(f); } catch (e) { console.error(`[core] failed to reload module ${f.id}`, e); return; }
  f.started = true;
  store.settings.ns(mod.id, mod.defaults || {});
  const res = { handles: [], listeners: [], storeCbs: [], themeCbs: [], tray: [], windows: new Set(), widget: null };
  const ctx = createContext(mod, res);
  Object.assign(f, { ctx, res, active: true });
  loaded.push({ mod, ctx });
  loaded.sort((a, b) => (a.mod.order || 100) - (b.mod.order || 100));
  try { mod.init && mod.init(ctx); console.log(`[core] module ready: ${mod.id}`); }
  catch (e) { console.error(`[core] module ${mod.id} crashed during init`, e); }
}

function stop(f) {
  if (!f.active) return;
  const { mod, res } = f;
  try { mod.dispose && mod.dispose(); } catch (e) { console.error(`[core] module ${f.id} failed to dispose`, e); }
  for (const c of res.handles) ipcMain.removeHandler(c);
  for (const [c, fn] of res.listeners) ipcMain.removeListener(c, fn);
  for (const fn of res.storeCbs) store.settings.removeListener('change', fn);
  for (const fn of res.themeCbs) theme.removeListener('change', fn);
  for (const g of res.tray) { const i = hooks.trayItems.indexOf(g); if (i >= 0) hooks.trayItems.splice(i, 1); }
  for (const w of [...res.windows]) { try { if (!w.isDestroyed()) w.destroy(); } catch {} }
  const i = loaded.findIndex(l => l.mod === mod);
  if (i >= 0) loaded.splice(i, 1);
  taskbar.setOverlay(f.id, false);
  Object.assign(f, { active: false, ctx: null, res: null });
  taskbar.layout();
  console.log(`[core] module stopped: ${f.id}`);
}

module.exports = {
  hooks,
  loaded,
  makeWindow,
  featureConf,
  // Every feature found on disk, running or not, for the Features list in Settings.
  features() {
    const order = store.settings.get('core').order;
    return registry.slice().sort((a, b) => taskbar.rank(order, a.id, a.order) - taskbar.rank(order, b.id, b.order)).map(f => ({ id: f.id, name: f.name, description: f.description, ...featureConf(f.id), active: !!f.active, style: taskbar.style.get(f.id), styleDesktop: taskbar.style.get(f.id + '@desktop'), compactable: taskbar.style.supportsCompact(f.id) }));
  },
  loadAll() {
    const dirs = fs.existsSync(ROOT) ? fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()) : [];
    for (const d of dirs) {
      const dir = path.join(ROOT, d.name);
      const file = path.join(dir, 'index.js');
      if (!fs.existsSync(file)) continue;
      try {
        const mod = require(file);
        if (!mod.id) mod.id = d.name;
        registry.push({ id: mod.id, name: mod.name || mod.id, description: mod.description || '', order: mod.order || 100, dir, file, mod, active: false });
      } catch (e) { console.error(`[core] failed to load module ${d.name}`, e); }
    }
    registry.sort((a, b) => a.order - b.order);
    for (const f of registry) if (featureConf(f.id).enabled) start(f);
    return loaded;
  },
  // Re-reads Settings > General > Features: starts, stops and moves widgets to match.
  applyFeatures() {
    for (const f of registry) {
      const conf = featureConf(f.id);
      if (conf.enabled && !f.active) start(f);
      else if (!conf.enabled && f.active) stop(f);
      if (f.active && f.res && f.res.group) f.res.group.setPlace(conf.place);
    }
  },
  // Asks every running feature to write what it still holds in memory (history files and the like).
  flushAll() { for (const { mod } of loaded) { try { mod.flush && mod.flush(); } catch (e) { console.error(`[core] module ${mod.id} failed to flush`, e); } } },
  disposeAll() { for (const { mod } of loaded) { try { mod.dispose && mod.dispose(); } catch {} } },
};
