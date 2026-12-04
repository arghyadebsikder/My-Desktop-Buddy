// Hosts every module widget. Taskbar widgets sit side by side on the LEFT of the taskbar and are
// kept above it; desktop widgets are handled by ./desktop (behind windows, draggable).
const { screen } = require('electron');
const native = require('./native');
const desktop = require('./desktop');
const style = require('./widget-style');
const theme = require('./theme');

const hooks = { saveOrder: null, saveStyle: null };
const widgets = []; // { id, order, width, win, visible, place, bounds, hovered, hoverCbs, clickCbs, placeCbs, dragCbs }
let core = {};
let timer = null;
let deskTimer = null;
let busyHidden = false;
const overlays = new Set(); // features that have a full-screen window up (blurred reminder, focus break)

function getRect() {
  const d = screen.getPrimaryDisplay();
  const b = d.bounds, wa = d.workArea;
  let edge = core.taskbarEdge || 'auto';
  let rect = null;

  const phys = native.taskbarRect();
  if (phys && phys.width > phys.height) {
    try { rect = screen.screenToDipRect(null, phys); } catch { rect = null; }
  }
  if (!rect) {
    const topH = wa.y - b.y;
    const botH = (b.y + b.height) - (wa.y + wa.height);
    if (topH > 0) rect = { x: b.x, y: b.y, width: b.width, height: topH };
    else if (botH > 0) rect = { x: b.x, y: wa.y + wa.height, width: b.width, height: botH };
  }
  if (edge === 'auto') edge = rect ? (rect.y <= b.y + 2 ? 'top' : 'bottom') : 'top';
  let height = core.taskbarHeight > 0 ? core.taskbarHeight : (rect ? Math.round(rect.height) : 48);
  if (height < 24 || height > 120) height = 48;
  const y = edge === 'top' ? b.y : b.y + b.height - height;
  return { x: b.x, y, width: b.width, height, edge, scaleFactor: d.scaleFactor };
}

// Left-to-right position of a widget or feature: the order chosen by the user (core.order, a list of ids,
// changed by dragging on the taskbar or in Settings > General > Features), then the module's own default.
function rank(order, id, fallback) {
  const i = Array.isArray(order) ? order.indexOf(id) : -1;
  return i >= 0 ? i : 1000 + (fallback || 100);
}
const byRank = (a, b) => rank(core.order, a.id, a.order) - rank(core.order, b.id, b.order) || a.order - b.order;

// x where the first taskbar widget starts.
function startX() { return getRect().x + (Number(core.offsetX) || 0); }

function layout() {
  const r = getRect();
  style.setBarHeight(r.height);
  let x = r.x + (Number(core.offsetX) || 0);
  const gap = Number(core.widgetGap) || 0;
  const sorted = tbDrag ? tbDrag.seq : widgets.filter(w => !w.win.isDestroyed() && w.place !== 'desktop').sort(byRank);
  for (const w of sorted) {
    if (!w.visible) continue;
    const wd = style.px(w);
    style.apply(w);
    if (w.dragging) { x += wd + gap; continue; } // follows the cursor while it is being dragged
    const bounds = { x: Math.round(x), y: Math.round(r.y), width: wd, height: Math.round(r.height) };
    w.bounds = bounds;
    w.win.setBounds(bounds);
    x += wd + gap;
  }
  desktop.layout(widgets);
}

/* ---- drag to reorder the taskbar widgets ---- */
let tbDrag = null;
let tbTimer = null;

function startTaskbarPress(w) {
  if (tbDrag || w.place === 'desktop' || core.taskbarLocked || !w.bounds) return;
  const p = screen.getCursorScreenPoint();
  const centres = new Map();
  for (const o of widgets) if (!o.win.isDestroyed() && o.place !== 'desktop' && o.visible && o.bounds) centres.set(o, o.bounds.x + o.bounds.width / 2);
  tbDrag = { w, sx: p.x, ox: w.bounds.x, moved: false, seq: null, centres };
  clearInterval(tbTimer);
  tbTimer = setInterval(() => { try { stepTaskbarDrag(); } catch (e) { console.error(e); endTaskbarDrag(); } }, 16);
}

function stepTaskbarDrag() {
  const d = tbDrag;
  if (!d || d.w.win.isDestroyed()) return endTaskbarDrag();
  if (!native.leftButtonDown()) return endTaskbarDrag();
  const w = d.w;
  const p = screen.getCursorScreenPoint();
  const dx = p.x - d.sx;
  const vis = widgets.filter(o => !o.win.isDestroyed() && o.place !== 'desktop' && o.visible).sort(byRank);
  if (!d.moved) {
    if (Math.abs(dx) < 8 || vis.length < 2) return;
    d.moved = true; w.dragging = true;
    setHovered(w, false);
    try { w.win.webContents.send('core:drag', true); } catch {}
    for (const fn of w.dragCbs || []) { try { fn('start'); } catch (e) { console.error(e); } }
  }
  const r = getRect();
  const gap = Number(core.widgetGap) || 0;
  const startAt = r.x + (Number(core.offsetX) || 0);
  const total = vis.reduce((n, o) => n + style.px(o) + gap, 0) - gap;
  const x = Math.round(Math.min(Math.max(d.ox + dx, startAt), startAt + total - style.px(w)));
  // Where would it land? Count the widgets whose slot centre lies to the left of the dragged centre.
  const others = vis.filter(o => o !== w);
  // Compare with where each widget sat when the drag began, so a small nudge never swaps two widgets.
  // A widget moves ahead of another once the dragged edge facing it passes that widget's centre.
  const own = d.centres.get(w) ?? 0, left = x, right = x + style.px(w);
  let idx = 0;
  for (const o of others) {
    const c = d.centres.get(o) ?? 0;
    if (c < own ? !(left < c) : right > c) idx++;
  }
  const seq = others.slice(); seq.splice(idx, 0, w);
  d.seq = seq;
  layout();
  w.bounds = { x, y: Math.round(r.y), width: style.px(w), height: Math.round(r.height) };
  w.win.setBounds(w.bounds);
}

function endTaskbarDrag() {
  clearInterval(tbTimer); tbTimer = null;
  const d = tbDrag;
  if (!d) return;
  if (!d.moved) { tbDrag = null; return; }
  const w = d.w;
  const ids = (d.seq || []).map(o => o.id);
  w.suppressClickUntil = Date.now() + 400;
  w.noHoverUntil = Date.now() + 700;
  w.dragging = false;
  tbDrag = null;
  try { w.win.webContents.send('core:drag', false); } catch {}
  for (const fn of w.dragCbs || []) { try { fn('end'); } catch (e) { console.error(e); } }
  // Hidden or off widgets keep their saved place after the ones we just arranged.
  const order = [...ids, ...((core.order || []).filter(id => !ids.includes(id)))];
  core = { ...core, order };               // use the new order right away, whatever the store does
  if (hooks.saveOrder) { try { hooks.saveOrder(order); } catch (e) { console.error(e); } }
  // Always re-snap every widget into its own slot. If the widget was dropped back where it started the
  // order is unchanged, the store sends no change event, and nothing else would move it off the drop spot.
  layout();
}

/* ---- Ctrl + drag a widget to resize it (taskbar and desktop) ---- */
let rsz = null;
let rszTimer = null;

function startResize(w) {
  if (rsz || !w.bounds) return;
  const p = screen.getCursorScreenPoint();
  rsz = { w, sx: p.x, sw: Math.max(20, w.bounds.width), s0: style.get(style.keyOf(w)).scale, last: style.get(style.keyOf(w)).scale };
  w.suppressClickUntil = Date.now() + 600;
  clearInterval(rszTimer);
  rszTimer = setInterval(() => { try { stepResize(); } catch (e) { console.error(e); endResize(); } }, 40);
}

function stepResize() {
  const d = rsz;
  if (!d || d.w.win.isDestroyed()) return endResize();
  if (!native.leftButtonDown()) return endResize();
  const dx = screen.getCursorScreenPoint().x - d.sx;
  const next = Math.min(style.maxFor(d.w.place), Math.max(style.MIN_SCALE, Math.round(d.s0 * (d.sw + dx) / d.sw / 5) * 5));
  if (next === d.last) return;
  d.last = next;
  d.w.suppressClickUntil = Date.now() + 600;
  if (hooks.saveStyle) hooks.saveStyle(style.keyOf(d.w), { scale: next });
}

function endResize() {
  clearInterval(rszTimer); rszTimer = null;
  const d = rsz; rsz = null;
  if (!d) return;
  d.w.suppressClickUntil = Date.now() + 500;
  d.w.noHoverUntil = Date.now() + 700;
  d.w.pressStartedInside = false;
}

function setHovered(w, inside) {
  if (inside === !!w.hovered) return;
  w.hovered = inside;
  if (inside && w.group) w.group.active = w; // popups hang off the copy the cursor is on
  try { w.win.webContents.send('core:hover', inside); } catch {}
  for (const fn of w.hoverCbs || []) { try { fn(inside); } catch (e) { console.error(e); } }
}
desktop.init({ setHovered });
// A theme flip makes the module pages repaint themselves; put each widget's own look back afterwards.
theme.on('change', () => setTimeout(() => { for (const w of widgets) { style.reset(w); style.apply(w); } }, 400));

// Hover is tracked from the cursor position instead of DOM mouse events: on Windows the taskbar
// often sits above (or steals mouse input from) windows that overlap it, so mouseenter is unreliable.
let hoverTimer = null;
let wasDown = false;

// One click per press, whether it arrives from the DOM or from the native button watcher.
// A press that ended a desktop-widget drag is not a click.
function fireClick(w, source) {
  const t = Date.now();
  if (w.dragging || t < (w.suppressClickUntil || 0)) return;
  if (t - (w.lastClick || 0) < 400) return;
  w.lastClick = t;
  if (w.group) w.group.active = w;
  for (const fn of w.clickCbs || []) { try { fn(source); } catch (e) { console.error(e); } }
}

function trackHover() {
  const p = screen.getCursorScreenPoint();
  const down = native.leftButtonDown();
  const pressed = down === true && !wasDown;
  const released = down === false && wasDown;
  if (down !== null) wasDown = down;
  for (const w of widgets) {
    if (w.win.isDestroyed() || w.dragging || (rsz && rsz.w === w)) continue;
    if (down && w.pointed && !w.pressStartedInside) w.pressStartedInside = true;
    if (released) {
      if (w.pressStartedInside && w.pointed) fireClick(w, 'native');
      w.pressStartedInside = false;
    }
    const b = w.bounds;
    let inside = !!b && w.visible && w.win.isVisible() &&
      p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    // A desktop widget is usually under other windows: only count the cursor when it is really on ours.
    // Two independent checks, either one can rule it out: the real window order at the pointer, and which
    // window Windows says is under the pointer.
    if (inside && w.place === 'desktop' && native.available) {
      const h = w.hwnd || (w.hwnd = native.hwndOf(w.win));
      if (native.coveredAtCursor(h) === true || native.foreignAppUnderCursor() === true) inside = false;
    }
    if (pressed && inside) {
      if (native.ctrlDown()) startResize(w);
      else if (w.place === 'desktop') desktop.startPress(w);
      else startTaskbarPress(w);
    }
    w.pointed = inside;
    // Hovering a desktop widget opens its panel only while the desktop is what you are using. With another
    // app in front the panel stays shut (clicking a visible widget still works).
    const armed = inside && (w.place !== 'desktop' || desktop.isActive() || !native.available);
    // Right after a drop, do not let the cursor resting on the widget reopen its popup.
    setHovered(w, armed && Date.now() >= (w.noHoverUntil || 0));
  }
}

function keepOnTop() {
  if (!tbDrag) {
    let stuck = false;
    for (const w of widgets) if (w.place !== 'desktop' && w.dragging && !w.win.isDestroyed()) { w.dragging = false; stuck = true; }
    if (stuck) layout();
  }
  const busy = core.hideInFullscreen !== false && native.userState() === 'busy';
  for (const w of widgets) {
    if (w.win.isDestroyed() || w.place === 'desktop') continue;
    if (!w.visible || busy) { if (w.win.isVisible()) w.win.hide(); continue; }
    if (!w.win.isVisible()) w.win.showInactive();
    // While a module shows a full-screen overlay the widgets stay put under it, instead of fighting it for the top spot (that flashes).
    if (core.keepOnTop !== false && !overlays.size) { w.win.setAlwaysOnTop(true, 'screen-saver'); w.win.moveTop(); }
  }
  if (busy !== busyHidden) busyHidden = busy;
}

// Moves a widget between the taskbar and the desktop.
function setPlace(w, place) {
  place = place === 'desktop' ? 'desktop' : 'taskbar';
  if (w.place === place) return;
  w.place = place;
  w.hwnd = 0;
  setHovered(w, false);
  if (w.win.isDestroyed()) return;
  if (place === 'taskbar') { w.win.setAlwaysOnTop(true, 'screen-saver'); }
  else { w.win.setAlwaysOnTop(false); }
  desktop.decorate(w, false);
  layout();
  if (w.visible) { w.win.showInactive(); desktop.stack(w); }
  for (const fn of w.placeCbs || []) { try { fn(place); } catch (e) { console.error(e); } }
}

module.exports = {
  setOverlay(id, on) { if (on) overlays.add(id); else overlays.delete(id); },
  // One line per widget for Settings > General > Check Windows features.
  debugLines() {
    const lines = [`taskbar z${native.taskbarZ()}`];
    widgets.filter(w => !w.win.isDestroyed()).forEach(w => {
      const b = w.bounds || {};
      lines.push(`${w.id}/${w.place}: ${w.visible && w.win.isVisible() ? 'shown' : 'hidden'} at ${b.x},${b.y} ${b.width}x${b.height} z${native.zIndex(w.hwnd || (w.hwnd = native.hwndOf(w.win)))}`);
    });
    return lines;
  },
  fireClick,
  entryFor: wc => widgets.find(w => !w.win.isDestroyed() && w.win.webContents === wc),
  getRect,
  startX,
  layout,
  setPlace,
  isBusy: () => native.userState() === 'busy',
  userState: () => native.userState(),
  setCore(c) { core = c || {}; style.setCore(core); desktop.setCore(core); layout(); },
  style,
  // Moves a desktop widget to a screen corner ('top-left' | 'top-right' | 'bottom-left' | 'bottom-right').
  snapDesktop(id, corner) { const w = widgets.find(o => o.id === id && !o.win.isDestroyed()); if (!w) return false; desktop.snap(widgets, w, corner); layout(); return true; },
  hooks,
  rank,
  add(entry) {
    entry.place = entry.place === 'desktop' ? 'desktop' : 'taskbar';
    widgets.push(entry);
    entry.win.webContents.on('did-finish-load', () => { desktop.decorate(entry, true); style.reset(entry); style.apply(entry); });
    entry.win.on('closed', () => { const i = widgets.indexOf(entry); if (i >= 0) widgets.splice(i, 1); layout(); });
    layout();
  },
  // First show of a freshly created widget window.
  reveal(entry) {
    layout();
    if (!entry.visible || entry.win.isDestroyed()) return;
    entry.win.showInactive();
    desktop.stack(entry);
  },
  resetDesktopPositions() { desktop.resetPositions(); layout(); },
  start() {
    screen.on('display-metrics-changed', () => setTimeout(layout, 300));
    screen.on('display-added', () => setTimeout(layout, 300));
    screen.on('display-removed', () => setTimeout(layout, 300));
    clearInterval(timer);
    timer = setInterval(() => { try { keepOnTop(); } catch (e) { console.error(e); } }, 500);
    clearInterval(deskTimer);
    deskTimer = setInterval(() => { try { desktop.tick(widgets); } catch (e) { console.error(e); } }, 250);
    clearInterval(hoverTimer);
    hoverTimer = setInterval(() => { try { trackHover(); } catch (e) { console.error(e); } }, 90);
    setInterval(layout, 15_000); // catches taskbar moves / DPI changes we did not get events for
  },
};
