// Water reminder: a taskbar drop that drains until it's time to drink, a Dynamic-Island-style
// nudge on the left of the taskbar, and a short frozen + blurred focus break while you drink.
const { screen, desktopCapturer, powerMonitor, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');

const MIN = 60_000;
// The drink log is never trimmed: it only changes when you add a glass or press Undo.
const ui = f => path.join(__dirname, 'ui', f);

let ctx, s, widget, island, panel, focusWins = [];
let tick = null, pushTimer = null, nudgeTimer = null, focusGuard = null, toTopTimer = null;
let overlayTimer = null;
let islandOpening = false, islandReason = null, backdropWins = [], backdropShots = null, blockedPolls = 0, lastBlockedAt = 0;
let islandOpenedAt = 0, panelHiddenAt = 0, islandRect = null, islandMousePoll = null, islandIgnoring = null;

const defaults = {
  enabled: true,
  intervalMinutes: 60,
  snoozeShort: 5,
  snoozeLong: 10,
  drinkLabel: "I'll drink, like a good boy",
  focusEnabled: true,
  focusSeconds: 10,
  blurPx: 22,
  dimPercent: 30,
  goalGlasses: 8,
  glassMl: 250,
  activeHours: false,
  activeStart: '08:00',
  activeEnd: '23:30',
  waitWhenAway: true,
  awayMinutes: 5,
  holdFullscreen: true,
  holdDnd: true,
  nudgeMinutes: 3,
  sound: true,
  secretTaps: 10,
  islandWidth: 400,
  islandPosition: 'center',
  islandBlur: true,
  showCountdown: true,
};

const settingsSchema = [
  { type: 'section', label: 'Reminders' },
  { key: 'enabled', type: 'boolean', label: 'Remind me to drink water' },
  { key: 'intervalMinutes', type: 'number', label: 'Remind me again after I drink', min: 5, max: 480, step: 5, unit: 'min' },
  { key: 'snoozeShort', type: 'number', label: 'First snooze button', min: 1, max: 120, unit: 'min' },
  { key: 'snoozeLong', type: 'number', label: 'Second snooze button', min: 1, max: 240, unit: 'min' },
  { key: 'drinkLabel', type: 'text', label: 'Drink button text' },
  { key: 'nudgeMinutes', type: 'number', label: 'Nudge me again if I ignore the reminder', min: 0, max: 60, unit: 'min', help: '0 means never. The reminder stays on screen until you answer it.' },
  { key: 'sound', type: 'boolean', label: 'Play a soft drip sound' },

  { type: 'section', label: 'Reminder popup' },
  { key: 'islandPosition', type: 'select', label: 'Where the reminder appears', options: [
    { value: 'center', label: 'Middle of the screen' }, { value: 'taskbar', label: 'Under the taskbar, next to the drop' }] },
  { key: 'islandBlur', type: 'boolean', label: 'Blur the screen behind the reminder', help: 'Takes a snapshot of your screen and blurs it until you answer. Blur strength and darkness are set under Focus break.' },
  { key: 'holdFullscreen', type: 'boolean', label: 'Do not show it over a fullscreen app, game or presentation', help: 'The reminder waits and appears as soon as you leave.' },
  { key: 'holdDnd', type: 'boolean', label: 'Do not show it while Windows Do Not Disturb is on' },

  { type: 'section', label: 'Focus break' },
  { key: 'focusEnabled', type: 'boolean', label: 'Freeze and blur the screen while I drink' },
  { key: 'focusSeconds', type: 'number', label: 'Wait before "I have drunk water" unlocks', min: 3, max: 120, unit: 'sec' },
  { key: 'blurPx', type: 'number', label: 'Blur strength', min: 0, max: 60, unit: 'px', help: 'Also used behind the reminder.' },
  { key: 'dimPercent', type: 'number', label: 'Darken the screen', min: 0, max: 90, step: 5, unit: '%' },

  { type: 'section', label: 'Daily goal' },
  { key: 'goalGlasses', type: 'number', label: 'Glasses per day', min: 1, max: 30 },
  { key: 'glassMl', type: 'number', label: 'One glass is', min: 50, max: 1500, step: 50, unit: 'ml' },

  { type: 'section', label: 'Smart timing' },
  { key: 'activeHours', type: 'boolean', label: 'Only remind me during set hours' },
  { key: 'activeStart', type: 'time', label: 'From', showIf: { activeHours: true } },
  { key: 'activeEnd', type: 'time', label: 'Until', showIf: { activeHours: true } },
  { key: 'waitWhenAway', type: 'boolean', label: 'Hold reminders while I am away from the PC', help: 'Shows the reminder when you come back instead of while nobody is there.' },
  { key: 'awayMinutes', type: 'number', label: 'Count me as away after', min: 1, max: 60, unit: 'min', showIf: { waitWhenAway: true } },

  { type: 'section', label: 'Extras' },
  { key: 'secretTaps', type: 'number', label: 'Taps on empty space that open the pause menu', min: 3, max: 20 },
  { key: 'showCountdown', type: 'boolean', label: 'Show minutes left on the widget' },
  { type: 'action', label: 'Try the reminder now', button: 'Show reminder', action: 'testReminder' },
  { type: 'action', label: 'Remove the last glass you logged', button: 'Undo last glass', action: 'undoLast' },
];

// Small breadcrumb file (userData\\water-debug.log) so odd reminder behaviour can be traced after the fact.
function dbg(msg) {
  try {
    const f = path.join(ctx.paths.userData, 'water-debug.log');
    try { if (fs.statSync(f).size > 100_000) fs.writeFileSync(f, ''); } catch {}
    fs.appendFileSync(f, `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}

/* ---------------- state ---------------- */
const st = () => ctx.state.get();
const now = () => Date.now();
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function log() { return st().log || []; }
function todayCount() { const k = dayKey(now()); return log().filter(e => dayKey(e.t) === k).length; }
function history(days = 7) {
  const out = [];
  const L = log();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
    const k = dayKey(d.getTime());
    out.push({ day: k, label: d.toLocaleDateString(undefined, { weekday: 'short' }), count: L.filter(e => dayKey(e.t) === k).length });
  }
  return out;
}
function streak() {
  const goal = s.goalGlasses;
  let n = 0;
  const L = log();
  const d = new Date(); d.setHours(12, 0, 0, 0);
  // today counts only if already reached
  const countOn = date => L.filter(e => dayKey(e.t) === dayKey(date.getTime())).length;
  if (countOn(d) >= goal) n++;
  for (;;) { d.setDate(d.getDate() - 1); if (countOn(d) >= goal) n++; else break; if (n > 400) break; }
  return n;
}

function snapshot() {
  const S = st();
  const t = now();
  const paused = S.pausedUntil && S.pausedUntil > t;
  return {
    now: t,
    enabled: s.enabled,
    nextAt: S.nextAt,
    nextFrom: S.nextFrom || (S.nextAt - s.intervalMinutes * MIN),
    lastDrinkAt: S.lastDrinkAt || null,
    intervalMs: s.intervalMinutes * MIN,
    pausedUntil: paused ? S.pausedUntil : null,
    snoozed: !!S.snoozed,
    due: !paused && s.enabled && S.nextAt <= t,
    today: todayCount(),
    todayTimes: log().filter(e => dayKey(e.t) === dayKey(t)).map(e => e.t),
    goal: s.goalGlasses,
    glassMl: s.glassMl,
    history: history(7),
    streak: streak(),
    quiet: s.activeHours && !inActiveHours(t),
    settings: { ...s },
  };
}

function push() {
  const snap = snapshot();
  ctx.broadcast('state', snap);
  return snap;
}

function setNext(ms, extra = {}) { ctx.state.set({ nextAt: ms, nextFrom: now(), ...extra }); push(); }

function logDrink() {
  const t = now();
  const L = log().slice();
  L.push({ t, ml: s.glassMl });
  ctx.state.set({ log: L, lastDrinkAt: t, nextAt: t + s.intervalMinutes * MIN, nextFrom: t, snoozed: false });
  push();
}

function undoLast() {
  const L = log().slice();
  if (!L.length) return 'Nothing to undo';
  L.pop();
  const last = L[L.length - 1];
  ctx.state.set({ log: L, lastDrinkAt: last ? last.t : null });
  push();
  return 'Removed the last glass';
}

function pause(minutes) {
  const until = now() + Math.max(1, Number(minutes) || 30) * MIN;
  ctx.state.set({ pausedUntil: until });
  closeIsland();
  push();
}
function resume() {
  ctx.state.set({ pausedUntil: null });
  push();
}

/* ---------------- timing rules ---------------- */
function parseHM(v) { const [h, m] = String(v || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); }
function inActiveHours(t) {
  if (!s.activeHours) return true;
  const d = new Date(t); const mins = d.getHours() * 60 + d.getMinutes();
  const a = parseHM(s.activeStart), b = parseHM(s.activeEnd);
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b; // supports overnight ranges
}
function userAway() {
  if (!s.waitWhenAway) return false;
  try {
    const state = powerMonitor.getSystemIdleState(s.awayMinutes * 60);
    return state === 'idle' || state === 'locked';
  } catch { return false; }
}

// Why the reminder must wait right now: a fullscreen app / game / presentation, or Windows Do Not Disturb.
function blockedBy() {
  const u = ctx.taskbar.userState();
  if (s.holdFullscreen && u === 'busy') return 'fullscreen';
  if (s.holdDnd && u === 'dnd') return 'dnd';
  return null;
}

function check() {
  const S = st();
  const t = now();
  if (S.pausedUntil && S.pausedUntil <= t) { ctx.state.set({ pausedUntil: null }); push(); }
  if (!s.enabled || (S.pausedUntil && S.pausedUntil > t)) return;
  // Our own full-screen windows (blur backdrop, 10 second break) look like a fullscreen app to Windows,
  // so the state is only read while none of them are up.
  const ours = focusWins.length || islandOpening || backdropWins.length || (island && island.isVisible());
  if (ours) return;
  const blocked = blockedBy();
  if (blocked) lastBlockedAt = t;
  if (!S.nextAt || S.nextAt > t) return;
  if (!inActiveHours(t)) return;
  if (userAway()) return;
  // stays due while you are in a fullscreen app or Do Not Disturb, and shows a few seconds after you leave
  if (blocked || t - lastBlockedAt < 3000) { if (blocked) dbg(`held: ${blocked}`); return; }
  showIsland('due');
}

/* ---------------- windows ---------------- */
function islandBounds() {
  const width = Math.max(320, Math.min(560, s.islandWidth || 400)) + 40; // + shadow room
  const height = 300;
  if (s.islandPosition === 'center') {
    // The card sits slightly above the exact middle, which reads as centered.
    const wa = screen.getPrimaryDisplay().workArea;
    const cx = wa.x + wa.width / 2, cy = wa.y + wa.height / 2;
    return { x: Math.round(cx - width / 2), y: Math.round(cy - 130), width, height, edge: 'top', mode: 'center', pill: { x: 20, width: width - 40, height: 36 } };
  }
  const r = ctx.taskbar.getRect();
  // The island drops down from just under the taskbar (or rises just above a bottom taskbar),
  // lined up with the drop, so it never covers the taskbar or the other widgets.
  const onTaskbar = widget && widget.place() === 'taskbar';
  const wb = onTaskbar ? widget.bounds() : { x: ctx.taskbar.startX(), y: r.y, width: s.showCountdown ? 120 : 52, height: r.height };
  const disp = screen.getDisplayMatching({ x: wb.x, y: wb.y, width: wb.width, height: wb.height });
  const wa = disp.workArea;
  const edge = r.edge === 'bottom' ? 'bottom' : 'top';
  const GAP = 2; // the island itself sits 4px inside the window, so it ends up ~6px off the taskbar
  const y = edge === 'top' ? Math.max(wa.y, r.y + r.height) + GAP : Math.min(wa.y + wa.height, r.y) - height - GAP;
  const x = Math.min(Math.max(wa.x, wb.x - 20), wa.x + wa.width - width);
  return { x, y, width, height, edge, mode: 'taskbar', pill: { x: wb.x - x, width: wb.width, height: 36 } };
}

function ensureIsland() {
  if (island && !island.isDestroyed()) return island;
  island = ctx.createWindow({
    html: ui('island.html'),
    frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: true, show: false,
  });
  island.setAlwaysOnTop(true, 'screen-saver');
  island.on('closed', () => { island = null; });
  return island;
}

async function showIsland(reason) {
  if (islandOpening) return;
  islandOpening = true;
  try {
    push();
    islandReason = reason; blockedPolls = 0;
    dbg(`show reminder (${reason}) position=${s.islandPosition} blur=${s.islandBlur} state=${ctx.taskbar.userState()}`);
    const blur = s.islandBlur && s.blurPx > 0;
    if (blur) await showBackdrop();
    const w = ensureIsland();
    const b = islandBounds();
    w.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    const open = () => {
      ctx.send(w, 'open', { reason, edge: b.edge, mode: b.mode, pill: b.pill, snap: snapshot() });
      w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.moveTop();
    };
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', open); else open();
    islandOpenedAt = now();
  } finally { islandOpening = false; }
  // Only the black island takes the mouse; the rest of this transparent window lets clicks through.
  clearInterval(islandMousePoll); islandIgnoring = null;
  islandMousePoll = setInterval(() => {
    if (!island || island.isDestroyed() || !island.isVisible()) { clearInterval(islandMousePoll); return; }
    const p = screen.getCursorScreenPoint(), wb = island.getBounds();
    const r = islandRect;
    const inside = !!r && p.x >= wb.x + r.x && p.x <= wb.x + r.x + r.width && p.y >= wb.y + r.y && p.y <= wb.y + r.y + r.height;
    if (islandIgnoring !== !inside) { islandIgnoring = !inside; island.setIgnoreMouseEvents(!inside, { forward: true }); }
  }, 60);
  clearInterval(nudgeTimer);
  nudgeTimer = setInterval(() => {
    if (!island || !island.isVisible()) return clearInterval(nudgeTimer);
    // A game or Do Not Disturb started while the reminder was up: step aside, it comes back when you are out.
    // (Not while our blur backdrop is up: that full-screen window would look like the very app we are avoiding.)
    if (islandReason === 'due' && !backdropWins.length) {
      const why = blockedBy();
      if (why && ++blockedPolls >= 2) { blockedPolls = 0; dbg(`step aside: ${why}`); closeIsland(true); return; }
      if (!why) blockedPolls = 0;
    }
    island.setAlwaysOnTop(true, 'screen-saver'); island.moveTop();
    if (s.nudgeMinutes > 0 && now() - islandOpenedAt >= s.nudgeMinutes * MIN) {
      islandOpenedAt = now();
      ctx.send(island, 'nudge');
    }
  }, 1500);
}

// Hides just the card (the blur stays), used when the break takes over from the reminder.
function hideIslandOnly() {
  clearInterval(nudgeTimer); clearInterval(islandMousePoll);
  if (island && !island.isDestroyed() && island.isVisible()) island.hide();
}

function closeIsland(instant) {
  clearInterval(nudgeTimer);
  const hadBackdrop = backdropWins.length > 0;
  hideBackdrop(instant);
  if (!island || island.isDestroyed() || !island.isVisible()) return instant && hadBackdrop ? new Promise(r => setTimeout(r, 120)) : Promise.resolve();
  if (instant) { island.hide(); return hadBackdrop ? new Promise(r => setTimeout(r, 120)) : Promise.resolve(); }
  ctx.send(island, 'close');
  return new Promise(res => setTimeout(() => { if (island && !island.isDestroyed()) island.hide(); res(); }, 420));
}

const PANEL_W = 360, PANEL_H = 470;
let panelMode = null, panelShowT = null, panelLeavePoll = null, outsideSince = 0;

function ensurePanel() {
  if (panel && !panel.isDestroyed()) return panel;
  panel = ctx.createWindow({
    html: ui('panel.html'),
    width: PANEL_W, height: PANEL_H, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    hasShadow: false, show: false,
  });
  panel.setAlwaysOnTop(true, 'screen-saver');
  // Clicking inside a hover-opened panel focuses it: from then on it stays until you click away.
  panel.on('focus', () => { panelMode = 'pinned'; stopLeavePoll(); ctx.send(panel, 'mode', 'pinned'); });
  panel.on('blur', () => setTimeout(() => {
    if (panel && !panel.isDestroyed() && !panel.isFocused() && panelMode === 'pinned') hidePanel();
  }, 60));
  panel.on('closed', () => { panel = null; panelMode = null; });
  return panel;
}

function panelVisible() { return !!(panel && !panel.isDestroyed() && panel.isVisible()); }

function openPanel(mode) {
  const w = ensurePanel();
  const pos = widget.popupBounds(PANEL_W, PANEL_H, 2);
  w.setBounds({ x: pos.x, y: pos.y, width: PANEL_W, height: PANEL_H });
  const wasVisible = panelVisible();
  panelMode = mode;
  const show = () => {
    ctx.send(w, 'state', snapshot());
    if (!wasVisible) ctx.send(w, 'opened', { edge: pos.edge });
    ctx.send(w, 'mode', mode);
    if (mode === 'pinned') { w.show(); w.focus(); stopLeavePoll(); }
    else { w.showInactive(); startLeavePoll(); }
    w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop();
  };
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', show); else show();
}

function hidePanel() {
  clearTimeout(panelShowT); stopLeavePoll();
  if (panelVisible()) { panel.hide(); panelHiddenAt = now(); }
  panelMode = null;
}

function inRect(p, r, pad = 0) { return r && p.x >= r.x - pad && p.x <= r.x + r.width + pad && p.y >= r.y - pad && p.y <= r.y + r.height + pad; }

function startLeavePoll() {
  stopLeavePoll(); outsideSince = 0;
  panelLeavePoll = setInterval(() => {
    if (!panelVisible() || panelMode !== 'hover') return stopLeavePoll();
    const p = screen.getCursorScreenPoint();
    const wb = widget.bounds(), pb = panel.getBounds();
    const top = Math.min(wb.y + wb.height, pb.y + pb.height), bottom = Math.max(wb.y, pb.y);
    const bridge = { x: Math.min(wb.x, pb.x), y: Math.min(top, bottom), width: Math.max(wb.x + wb.width, pb.x + pb.width) - Math.min(wb.x, pb.x), height: Math.abs(bottom - top) };
    // the panel's visible card is inset 8px inside its window
    const card = { x: pb.x + 8, y: pb.y + 8, width: pb.width - 16, height: pb.height - 16 };
    if (inRect(p, wb, 2) || inRect(p, card, 4) || inRect(p, bridge)) { outsideSince = 0; return; }
    if (!outsideSince) outsideSince = now();
    if (now() - outsideSince > 350) hidePanel();
  }, 90);
}
function stopLeavePoll() { clearInterval(panelLeavePoll); panelLeavePoll = null; }

function onWidgetHover(on) {
  clearTimeout(panelShowT);
  if (!on) return; // leaving is handled by the leave poll so you can move into the panel
  if (panelVisible()) return;
  if (island && !island.isDestroyed() && island.isVisible()) return; // the reminder already covers this spot
  if (focusWins.length) return;
  panelShowT = setTimeout(() => openPanel('hover'), 180);
}

function togglePanel() {
  clearTimeout(panelShowT);
  if (panelVisible() && panelMode === 'pinned') { hidePanel(); return; }
  if (now() - panelHiddenAt < 300) return; // the click that blurred the panel should just close it
  openPanel('pinned');
}

/* ---------------- screen snapshot + blurred backdrop ---------------- */
// One JPEG per display, keyed by display id. Empty when capture is not possible.
async function captureShots() {
  const displays = screen.getAllDisplays();
  const shots = {};
  try {
    const maxW = Math.max(...displays.map(d => d.size.width)), maxH = Math.max(...displays.map(d => d.size.height));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: maxW, height: maxH } });
    for (const src of sources) shots[String(src.display_id)] = src.thumbnail.toJPEG(82);
    if (sources.length === 1 && displays.length === 1) shots[String(displays[0].id)] = sources[0].thumbnail.toJPEG(82);
  } catch (e) { ctx.log('screen capture failed, using dim overlay', e.message); }
  return shots;
}

// Blurs every display behind the reminder. Clicks on it do nothing, so answer with the buttons.
async function showBackdrop() {
  hideBackdrop(true);
  const t0 = now();
  const shots = await captureShots();
  backdropShots = shots; // the 10 second break reuses it, so the blur never lets go
  const displays = screen.getAllDisplays();
  const wins = [];
  backdropWins = wins;
  for (const d of displays) {
    // Same window recipe as the 10 second break: opaque, topmost, exactly the display.
    const w = ctx.createWindow({
      html: ui('backdrop.html'),
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false, show: false, backgroundColor: '#000000',
      enableLargerThanScreen: true,
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setBounds(d.bounds);
    w._ready = new Promise(res => { w._resolveReady = res; });
    const img = shots[String(d.id)];
    w.webContents.once('did-finish-load', () => {
      ctx.send(w, 'start', { image: img ? 'data:image/jpeg;base64,' + img.toString('base64') : null });
    });
    wins.push(w);
  }
  // Show them only once the snapshot is decoded, so the screen never goes black or flickers first.
  await Promise.race([Promise.all(wins.map(w => w._ready)), new Promise(r => setTimeout(r, 1500))]);
  for (const w of wins) {
    if (w.isDestroyed()) continue;
    w.setAlwaysOnTop(true, 'screen-saver');
    w.showInactive();
    ctx.send(w, 'go', { blur: s.blurPx, dim: s.dimPercent });
  }
  dbg(`backdrop up on ${wins.length} display(s) after ${now() - t0} ms`);
  await new Promise(r => setTimeout(r, 260)); // let the blur start before the card appears
}

function hideBackdrop(instant) {
  const wins = backdropWins; backdropWins = []; backdropShots = null;
  for (const w of wins) {
    if (w.isDestroyed()) continue;
    if (instant) { w.destroy(); continue; }
    ctx.send(w, 'end');
    setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 520);
  }
}

/* ---------------- focus break ---------------- */
async function startFocus() {
  // When the blurred reminder is up, the break takes over its exact snapshot and blur, so the screen never unblurs in between.
  const carry = backdropWins.length > 0 && !!backdropShots;
  if (carry) hideIslandOnly(); else await closeIsland(true);
  hidePanel();
  if (!s.focusEnabled) { logDrink(); if (carry) hideBackdrop(false); return; }

  const displays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  let shots;
  if (carry) shots = backdropShots;
  else {
    await new Promise(r => setTimeout(r, 90)); // let the island disappear before we take the picture
    shots = await captureShots();
  }
  dbg(`break starts (carry blur: ${carry})`);

  focusWins = displays.map(d => {
    const w = ctx.createWindow({
      html: ui('focus.html'),
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: true, show: false, backgroundColor: '#000000',
      enableLargerThanScreen: true, kiosk: false,
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setBounds(d.bounds);
    w._primary = d.id === primaryId;
    w._ready = new Promise(res => { w._resolveReady = res; });
    const img = shots[String(d.id)];
    w.webContents.once('did-finish-load', () => {
      ctx.send(w, 'start', {
        primary: w._primary, preBlurred: carry,
        image: img ? 'data:image/jpeg;base64,' + img.toString('base64') : null,
        seconds: s.focusSeconds, blur: s.blurPx, dim: s.dimPercent, sound: s.sound,
        today: todayCount(),
        todayTimes: log().filter(e => dayKey(e.t) === dayKey(now())).map(e => e.t), goal: s.goalGlasses, glassMl: s.glassMl,
      });
      if (!carry) { w.show(); if (w._primary) w.focus(); }
    });
    w.on('close', e => { if (focusWins.includes(w) && !w._allowClose) e.preventDefault(); });
    return w;
  });
  if (carry) {
    // Each break window loads the same blurred picture and only appears once it is identical to what is on screen.
    await Promise.race([Promise.all(focusWins.map(w => w._ready)), new Promise(r => setTimeout(r, 1500))]);
    for (const w of focusWins) {
      if (w.isDestroyed()) continue;
      w.setAlwaysOnTop(true, 'screen-saver');
      w.show();
      if (w._primary) w.focus();
      ctx.send(w, 'reveal');
    }
    setTimeout(() => hideBackdrop(true), 250);
  }
  // Block the usual escape hatches during the break; Ctrl+Alt+Del always still works.
  try { globalShortcut.register('Alt+F4', () => {}); } catch {}
  clearInterval(toTopTimer);
  toTopTimer = setInterval(() => focusWins.forEach(w => { if (!w.isDestroyed()) { w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); } }), 400);
  clearTimeout(focusGuard);
  focusGuard = setTimeout(() => endFocus(false), Math.max(5 * MIN, s.focusSeconds * 1000 + 4 * MIN)); // safety valve
}

function endFocus(drank) {
  clearTimeout(focusGuard); clearInterval(toTopTimer);
  try { globalShortcut.unregister('Alt+F4'); } catch {}
  const wins = focusWins; focusWins = [];
  wins.forEach(w => { if (!w.isDestroyed()) { w._allowClose = true; ctx.send(w, 'end'); setTimeout(() => !w.isDestroyed() && w.close(), 520); } });
  if (drank) logDrink();
  else setNext(now() + s.snoozeShort * MIN, { snoozed: true });
}

const onUnlock = () => setTimeout(check, 1500);
const onResume = () => setTimeout(check, 3000);

/* ---------------- module ---------------- */
module.exports = {
  id: 'water',
  name: 'Water reminder',
  description: 'A drop that drains until your next glass, a reminder that grows out of the top of the screen, and a short blurred break while you drink.',
  order: 10,
  defaults,
  settingsSchema,

  init(c) {
    ctx = c;
    s = ctx.settings.get();
    // Tell core while our full-screen windows are up, so the taskbar widgets do not fight them for the top spot.
    overlayTimer = setInterval(() => {
      try { ctx.taskbar.setOverlay(!!(focusWins.length || islandOpening || backdropWins.length || (island && !island.isDestroyed() && island.isVisible()))); } catch { /* ignore */ }
    }, 120);
    ctx.settings.onChange((all, keys) => {
      s = all;
      if (keys.includes('intervalMinutes')) {
        const S = st();
        const base = S.lastDrinkAt || now();
        if (!S.snoozed) ctx.state.set({ nextAt: Math.max(now() + MIN, base + s.intervalMinutes * MIN), nextFrom: base });
      }
      if (keys.includes('showCountdown')) widget.setWidth(s.showCountdown ? 120 : 52);
      push();
    });

    // First run, or the PC was off for a long time: start fresh instead of nagging right at login.
    const S = st();
    if (!S.nextAt) ctx.state.set({ nextAt: now() + s.intervalMinutes * MIN, nextFrom: now() });
    else if (S.nextAt < now() - 30 * MIN) ctx.state.set({ nextAt: now() + 2 * MIN, nextFrom: now(), snoozed: false });

    widget = ctx.createWidget({ width: s.showCountdown ? 120 : 52, html: ui('widget.html') });

    ctx.ipc.handle('getState', () => snapshot());
    widget.onClick(() => togglePanel());
    widget.onHover(onWidgetHover);
    widget.onDrag(() => { clearTimeout(panelShowT); hidePanel(); });
    widget.onPlace(() => { clearTimeout(panelShowT); hidePanel(); });
    ctx.ipc.on('drink', () => startFocus());
    ctx.ipc.on('snooze', m => { closeIsland(); setNext(now() + Number(m) * MIN, { snoozed: true }); });
    ctx.ipc.on('drunk', () => endFocus(true));
    ctx.ipc.on('logNow', () => { logDrink(); });
    ctx.ipc.on('pause', m => pause(m));
    ctx.ipc.on('resume', () => resume());
    ctx.ipc.on('closeIsland', () => closeIsland());
    ctx.ipc.on('hidePanel', () => hidePanel());
    ctx.ipc.on('pinPanel', () => { if (panelVisible()) openPanel('pinned'); });
    ctx.ipc.on('openSettings', () => { hidePanel(); ctx.openSettings('water'); });
    ctx.ipc.on('remindNow', () => { hidePanel(); showIsland('manual'); });
    ctx.ipc.handle('testReminder', () => { setTimeout(() => showIsland('test'), 300); return 'Reminder on its way'; });
    ctx.ipc.handle('undoLast', () => undoLast());
    ctx.ipc.on('setWidth', w => widget.setWidth(w));
    ctx.ipc.on('islandRect', r => { islandRect = r; });
    ctx.ipc.on('focusReady', e => { const w = focusWins.find(x => !x.isDestroyed() && x.webContents === e.sender); if (w && w._resolveReady) w._resolveReady(); });
    ctx.ipc.on('backdropReady', e => { const w = backdropWins.find(x => !x.isDestroyed() && x.webContents === e.sender); if (w && w._resolveReady) w._resolveReady(); });

    ctx.tray.addItems(() => {
      const snap = snapshot();
      const items = [
        { label: `Water: ${snap.today} of ${snap.goal} glasses today`, enabled: false },
        { label: 'Drink now', click: () => startFocus() },
        { label: 'Log a glass without the break', click: () => logDrink() },
      ];
      if (snap.pausedUntil) items.push({ label: `Resume reminders (paused until ${new Date(snap.pausedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})`, click: resume });
      else items.push({ label: 'Pause water reminders', submenu: [
        { label: '30 minutes', click: () => pause(30) }, { label: '1 hour', click: () => pause(60) },
        { label: '2 hours', click: () => pause(120) }, { label: 'Until tomorrow', click: () => { const d = new Date(); d.setHours(24, 0, 0, 0); pause((d - now()) / MIN); } },
      ] });
      return items;
    });

    tick = setInterval(() => { try { check(); } catch (e) { ctx.log(e); } }, 5000);
    pushTimer = setInterval(push, 30_000); // keeps the countdown and day rollover fresh
    powerMonitor.on('unlock-screen', onUnlock);
    powerMonitor.on('resume', onResume);
  },

  // Runs when My Desktop Buddy quits or the Water feature is turned off in Settings. Core closes the windows.
  dispose() {
    clearInterval(overlayTimer); try { ctx.taskbar.setOverlay(false); } catch { /* ignore */ }
    clearInterval(tick); clearInterval(pushTimer); clearInterval(nudgeTimer); clearInterval(islandMousePoll);
    clearInterval(toTopTimer); clearTimeout(focusGuard); clearTimeout(panelShowT); stopLeavePoll();
    powerMonitor.removeListener('unlock-screen', onUnlock);
    powerMonitor.removeListener('resume', onResume);
    if (focusWins.length) { try { globalShortcut.unregister('Alt+F4'); } catch {} focusWins.forEach(w => { w._allowClose = true; }); focusWins = []; }
  },
};
