// Desktop widgets: a module's widget can live on the desktop instead of the taskbar.
// They sit behind normal windows like a desktop gadget, can be dragged anywhere (positions are
// saved), and stay visible after Win+D / "Show desktop": while the desktop itself is in front
// they are raised above it, and they drop back behind your windows when you switch to an app.
const { screen } = require('electron');
const native = require('./native');
const store = require('./settings');

const HEIGHT = 58;   // card height; a little taller than the taskbar for breathing room
const PAD_X = 6;     // extra room on each side of the widget inside the card
const MARGIN = 28;   // distance from the screen edge for the default spot

let core = {};
let showDesktop = false;
let drag = null;
let dragTimer = null;
let lastRestack = 0;
let hooks = { setHovered: () => {} };

// Window classes that can take focus without "Show desktop" ending (taskbar, Start, Alt+Tab...).
const NEUTRAL = new Set([
  'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland',
  'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow', 'MultitaskingViewFrame', 'ForegroundStaging',
  'TaskListThumbnailWnd', 'Xaml_WindowedPopupClass', '',
]);

const CSS = `
html[data-place="desktop"] { --sk-card: rgba(30, 33, 37, .84); --sk-card-line: rgba(255, 255, 255, .09); }
html[data-place="desktop"][data-theme="light"] { --sk-card: rgba(250, 251, 252, .88); --sk-card-line: rgba(0, 0, 0, .09); }
html[data-place="desktop"] body {
  background: var(--sk-card) !important;
  border-radius: 12px;
  box-shadow: inset 0 0 0 1px var(--sk-card-line);
  padding: 4px ${PAD_X}px !important;
  height: 100%;
  overflow: hidden;
}`;

const isDesktop = w => w.place === 'desktop';
const alive = w => w.win && !w.win.isDestroyed();
const hwnd = w => (w.hwnd || (w.hwnd = native.hwndOf(w.win)));

function size(w) { return { width: Math.round(w.width + PAD_X * 2), height: HEIGHT }; }

function positions() { return (store.state.get('core').desktopPos) || {}; }
function savePos(id, pos) { store.state.set('core', { desktopPos: { ...positions(), [id]: pos } }); }

function onScreen(r) {
  return screen.getAllDisplays().some(d => {
    const a = d.workArea;
    const ix = Math.min(r.x + r.width, a.x + a.width) - Math.max(r.x, a.x);
    const iy = Math.min(r.y + r.height, a.y + a.height) - Math.max(r.y, a.y);
    return ix >= 40 && iy >= 24;
  });
}

function clampToDisplay(r) {
  const a = screen.getDisplayMatching(r).workArea;
  return {
    ...r,
    x: Math.round(Math.min(Math.max(r.x, a.x), a.x + a.width - r.width)),
    y: Math.round(Math.min(Math.max(r.y, a.y), a.y + a.height - r.height)),
  };
}

// Widgets without a saved spot stack down the right side of the main screen, away from desktop icons.
function defaultPos(w, index) {
  const a = screen.getPrimaryDisplay().workArea;
  const s = size(w);
  return { x: a.x + a.width - s.width - MARGIN, y: a.y + MARGIN + index * (HEIGHT + 14) };
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function layout(all) {
  const saved = positions();
  const list = all.filter(w => alive(w) && isDesktop(w)).sort((a, b) => a.order - b.order);
  const placed = [];
  const fresh = [];
  for (const w of list) {
    const pos = saved[w.id];
    const r = pos ? { x: pos.x, y: pos.y, ...size(w) } : null;
    if (w.dragging) { if (w.bounds) placed.push(w.bounds); continue; }
    if (r && onScreen(r)) { place(w, clampToDisplay(r)); placed.push(w.bounds); }
    else fresh.push(w);
  }
  // A widget that has never been on the desktop takes the first free slot on the right and keeps it,
  // so turning another feature on or off never shuffles the others around.
  for (const w of fresh) {
    let r;
    for (let i = 0; i < 20; i++) {
      r = clampToDisplay({ ...defaultPos(w, i), ...size(w) });
      if (!placed.some(p => overlaps(p, r))) break;
    }
    place(w, r);
    placed.push(r);
    savePos(w.id, { x: r.x, y: r.y });
  }
}

function place(w, r) {
  w.bounds = r;
  if (!w.visible) return;
  const cur = w.win.getBounds();
  if (cur.x !== r.x || cur.y !== r.y || cur.width !== r.width || cur.height !== r.height) w.win.setBounds(r);
}

// Marks the page so the shared card style applies. The CSS only matches html[data-place="desktop"],
// so it is injected after every page load and the attribute is flipped when the placement changes.
function decorate(w, loaded) {
  if (!alive(w)) return;
  const wc = w.win.webContents;
  if (loaded) wc.insertCSS(CSS).catch(() => {});
  const val = isDesktop(w) ? 'desktop' : 'taskbar';
  wc.executeJavaScript(`document.documentElement.dataset.place = '${val}'; void 0`).catch(() => {});
}

function stack(w) {
  if (!alive(w) || !isDesktop(w) || !w.visible) return;
  if (showDesktop) {
    w.win.setAlwaysOnTop(true, 'floating');
  } else {
    if (w.win.isAlwaysOnTop()) w.win.setAlwaysOnTop(false);
    native.sendToBottom(hwnd(w));
  }
}

// Called about 3 times a second.
function tick(all) {
  const list = all.filter(w => alive(w) && isDesktop(w));
  if (!list.length) { showDesktop = false; return; }
  const fg = native.foreground();
  let changed = false;
  if (fg && !fg.own && !NEUTRAL.has(fg.cls)) {
    const sd = !!fg.desktop;
    if (sd !== showDesktop) { showDesktop = sd; changed = true; }
  }
  const now = Date.now();
  const periodic = now - lastRestack > 3000;
  for (const w of list) {
    if (!w.visible) { if (w.win.isVisible()) w.win.hide(); continue; }
    // Show desktop can minimise or hide every window; bring ours straight back.
    if (w.win.isMinimized()) { w.win.restore(); changed = true; }
    if (!w.win.isVisible()) { w.win.showInactive(); changed = true; }
    // Re-assert "behind everything" now and then; only raise on an actual Show desktop change.
    if (changed || (periodic && !showDesktop)) stack(w);
  }
  if (periodic) lastRestack = now;
}

/* ---------------- dragging ---------------- */

function startPress(w) {
  if (drag || !alive(w)) return;
  const p = screen.getCursorScreenPoint();
  const b = w.bounds || w.win.getBounds();
  drag = { w, sx: p.x, sy: p.y, ox: b.x, oy: b.y, moved: false };
  clearInterval(dragTimer);
  dragTimer = setInterval(() => { try { stepDrag(); } catch (e) { console.error(e); endDrag(); } }, 16);
}

function stepDrag() {
  const d = drag;
  if (!d || !alive(d.w)) return endDrag();
  if (!native.leftButtonDown()) return endDrag();
  const p = screen.getCursorScreenPoint();
  const dx = p.x - d.sx, dy = p.y - d.sy;
  if (!d.moved) {
    if (core.desktopLocked || Math.abs(dx) + Math.abs(dy) < 5) return;
    d.moved = true;
    d.w.dragging = true;
    hooks.setHovered(d.w, false);
    try { d.w.win.webContents.send('core:drag', true); } catch {}
    for (const fn of d.w.dragCbs || []) { try { fn('start'); } catch (e) { console.error(e); } }
  }
  const b = { ...(d.w.bounds || d.w.win.getBounds()), x: Math.round(d.ox + dx), y: Math.round(d.oy + dy) };
  d.w.bounds = b;
  d.w.win.setBounds(b);
}

function endDrag() {
  clearInterval(dragTimer); dragTimer = null;
  const d = drag; drag = null;
  if (!d || !d.moved || !alive(d.w)) { if (d && d.w) d.w.dragging = false; return; }
  const w = d.w;
  w.suppressClickUntil = Date.now() + 400;
  w.noHoverUntil = Date.now() + 700;
  const r = clampToDisplay(w.bounds);
  w.bounds = r;
  w.win.setBounds(r);
  savePos(w.id, { x: r.x, y: r.y });
  w.dragging = false;
  try { w.win.webContents.send('core:drag', false); } catch {}
  for (const fn of w.dragCbs || []) { try { fn('end'); } catch (e) { console.error(e); } }
}

module.exports = {
  HEIGHT, PAD_X,
  init(h) { hooks = { ...hooks, ...h }; },
  setCore(c) { core = c || {}; },
  layout,
  decorate,
  stack,
  tick,
  startPress,
  isDragging: () => !!(drag && drag.moved),
  resetPositions() { store.state.set('core', { desktopPos: {} }); },
};
