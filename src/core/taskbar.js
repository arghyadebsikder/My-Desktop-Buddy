// Places module widgets side by side on the LEFT of the taskbar and keeps them above it.
const { screen } = require('electron');
const native = require('./native');

const widgets = []; // { id, order, width, win, visible }
let core = {};
let timer = null;
let busyHidden = false;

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

function layout() {
  const r = getRect();
  let x = r.x + (Number(core.offsetX) || 0);
  const gap = Number(core.widgetGap) || 0;
  const sorted = widgets.filter(w => !w.win.isDestroyed()).sort((a, b) => a.order - b.order);
  for (const w of sorted) {
    if (!w.visible) continue;
    const bounds = { x: Math.round(x), y: Math.round(r.y), width: Math.round(w.width), height: Math.round(r.height) };
    w.bounds = bounds;
    w.win.setBounds(bounds);
    x += w.width + gap;
  }
}

function keepOnTop() {
  const busy = core.hideInFullscreen !== false && native.userState() === 'busy';
  for (const w of widgets) {
    if (w.win.isDestroyed()) continue;
    if (!w.visible || busy) { if (w.win.isVisible()) w.win.hide(); continue; }
    if (!w.win.isVisible()) w.win.showInactive();
    if (core.keepOnTop !== false) { w.win.setAlwaysOnTop(true, 'screen-saver'); w.win.moveTop(); }
  }
  if (busy !== busyHidden) busyHidden = busy;
}

module.exports = {
  getRect,
  layout,
  isBusy: () => native.userState() === 'busy',
  userState: () => native.userState(),
  setCore(c) { core = c || {}; layout(); },
  add(entry) {
    widgets.push(entry);
    entry.win.on('closed', () => { const i = widgets.indexOf(entry); if (i >= 0) widgets.splice(i, 1); layout(); });
    layout();
  },
  start() {
    screen.on('display-metrics-changed', () => setTimeout(layout, 300));
    screen.on('display-added', () => setTimeout(layout, 300));
    screen.on('display-removed', () => setTimeout(layout, 300));
    clearInterval(timer);
    timer = setInterval(() => { try { keepOnTop(); } catch (e) { console.error(e); } }, 800);
    setInterval(layout, 15_000); // catches taskbar moves / DPI changes we did not get events for
  },
};
