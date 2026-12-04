'use strict';
// Screen time monitor: counts how long you are actually using the PC (not idle, not locked), which
// apps you use, and shows it as a taskbar widget with a hover popup, history charts, break and
// eye-rest reminders, an optional daily limit and a late-night nudge.
// Everything stays on this PC (%APPDATA%\My Desktop Buddy\screen-time.json).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Notification, powerMonitor, screen, shell, dialog, app } = require('electron');
const { ScreenStore, dayKey, slotOf } = require('./lib/store');
const { Tracker } = require('./lib/tracker');
const insights = require('./lib/insights');
const foreground = require('./lib/foreground');
const { friendly } = require('./lib/names');

const ID = 'screen-time';
const POPUP_WIDTH = 460;
const WIDGET_WIDTH = 158;
const TICK_MS = 2000;

const defaults = {
  idleMinutes: 5,
  countFullscreen: true,
  trackApps: true,
  ignoredApps: '',
  dayStartHour: 0,
  widgetSecondLine: 'break',
  breakEnabled: true,
  breakEveryMin: 60,
  breakLengthMin: 5,
  breakRepeatMin: 15,
  eyeEnabled: false,
  limitEnabled: false,
  limitHours: 6,
  limitWarnPct: 80,
  lateEnabled: false,
  lateTime: '23:30',
  weekStart: 'mon',
  retentionYears: 0, // 0 = keep forever
  retentionMigrated: false,
};

const settingsSchema = [
  { type: 'section', label: 'What counts as screen time' },
  { key: 'idleMinutes', label: 'Stop counting when I have been away for', type: 'select', options: [
    { value: 1, label: '1 minute' }, { value: 2, label: '2 minutes' }, { value: 3, label: '3 minutes' }, { value: 5, label: '5 minutes' },
    { value: 10, label: '10 minutes' }, { value: 15, label: '15 minutes' }, { value: 30, label: '30 minutes' }],
    help: 'Away means no key press or mouse move. Time only counts while you are using the PC. A locked or sleeping PC never counts.' },
  { key: 'countFullscreen', label: 'Keep counting while a video or fullscreen app is on screen', type: 'boolean', help: 'Watching a film or playing a game needs no typing. Counts for up to 90 minutes without any input.' },
  { key: 'dayStartHour', label: 'A new day starts at', type: 'select', options: [
    { value: 0, label: 'Midnight' }, { value: 3, label: '3 AM' }, { value: 4, label: '4 AM' }, { value: 5, label: '5 AM' }, { value: 6, label: '6 AM' }],
    help: 'If you often work past midnight, move this later so the late hours stay with the day they belong to.' },
  { key: 'trackApps', label: 'Record which apps I use', type: 'boolean', help: 'Only the program name (like chrome.exe) is saved: never window titles, websites or what you type.' },
  { key: 'ignoredApps', label: 'Do not count these apps', type: 'text', placeholder: 'vlc, spotify', showIf: { trackApps: true }, help: 'Program names separated by commas. Time spent in them is left out completely.' },

  { type: 'section', label: 'Taskbar widget' },
  { key: 'widgetSecondLine', label: 'Small bar under today\'s total shows', type: 'select', options: [
    { value: 'break', label: 'Time since my last break' }, { value: 'limit', label: 'Progress toward my daily limit' }, { value: 'none', label: 'Nothing (just the total)' }] },

  { type: 'section', label: 'Break reminders' },
  { key: 'breakEnabled', label: 'Remind me to take a break', type: 'boolean', help: 'A Windows notification when you have been at the screen too long without a break.' },
  { key: 'breakEveryMin', label: 'Remind me after', type: 'number', min: 10, max: 240, step: 5, unit: 'min', showIf: { breakEnabled: true } },
  { key: 'breakRepeatMin', label: 'Remind me again every', type: 'number', min: 0, max: 120, step: 5, unit: 'min', showIf: { breakEnabled: true }, help: '0 reminds only once per stretch.' },
  { key: 'breakLengthMin', label: 'Being away this long counts as a break', type: 'number', min: 1, max: 30, step: 1, unit: 'min', help: 'A break ends your current stretch, and the "time since last break" starts again from zero.' },
  { key: 'eyeEnabled', label: 'Eye rest reminders (20-20-20)', type: 'boolean', help: 'Every 20 minutes of use: look at something 20 feet (6 m) away for 20 seconds.' },

  { type: 'section', label: 'Daily limit' },
  { key: 'limitEnabled', label: 'Set a daily screen time limit', type: 'boolean' },
  { key: 'limitHours', label: 'Limit per day', type: 'number', min: 0.5, max: 24, step: 0.5, unit: 'hours', showIf: { limitEnabled: true } },
  { key: 'limitWarnPct', label: 'Warn me at', type: 'number', min: 10, max: 100, step: 5, unit: '%', showIf: { limitEnabled: true } },

  { type: 'section', label: 'Late night' },
  { key: 'lateEnabled', label: 'Tell me when I am still on the screen late at night', type: 'boolean', help: 'One reminder per night. Screens late at night make it harder to fall asleep.' },
  { key: 'lateTime', label: 'Remind me after', type: 'time', showIf: { lateEnabled: true } },

  { type: 'section', label: 'History' },
  { key: 'weekStart', label: 'Week starts on', type: 'select', options: [
    { value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }, { value: 'sat', label: 'Saturday' }] },
  { key: 'retentionYears', label: 'Keep history for', type: 'select', options: [
    { value: 0, label: 'Forever (never delete)' }, { value: 1, label: '1 year' }, { value: 2, label: '2 years' }, { value: 3, label: '3 years' }, { value: 5, label: '5 years' }, { value: 10, label: '10 years' }] },
  { type: 'action', label: 'Pause or resume counting', button: 'Pause / resume', action: 'togglePauseSetting' },
  { type: 'action', label: 'Save the daily history as a spreadsheet (CSV)', button: 'Export…', action: 'exportCsv' },
  { type: 'action', label: 'Open the folder where history is saved', button: 'Open folder', action: 'openDataFolder' },
  { type: 'action', label: 'Delete all screen time history', button: 'Delete…', action: 'clearHistory' },
];

let ctx = null;
let widget = null;
let popup = null;
let store = null;
let tracker = null;
let pinned = false;
let disposed = false;
let tickTimer = null;
let flushTimer = null;
let pruneTimer = null;
let hoverPoll = null;
let outsideSince = 0;
let showTimer = null;
let lastBlurHide = 0;
let lockedFlag = false;
let suspendedFlag = false;
let pausedUntil = 0;
let lastWidgetPush = 0;
let lastState = '';
const iconCache = new Map(); // exe -> data URL ('' when there is none)
const powerHandlers = [];

const S = () => ({ ...defaults, ...(ctx.settings.get() || {}) });
// Years of history to keep; 0 = forever. Older versions defaulted to 5 years: switch to "forever" once.
function retention() {
  const s = ctx.settings.get() || {};
  if (!s.retentionMigrated) ctx.settings.set({ retentionYears: 0, retentionMigrated: true });
  const n = Number(S().retentionYears);
  return n > 0 ? n : 0;
}
const persisted = () => ctx.state.get() || {};
const log = (...a) => { try { ctx.log(...a); } catch { /* ignore */ } };
const startHour = () => Number(S().dayStartHour) || 0;
const todayKey = () => slotOf(Date.now(), startHour()).key;

function dur(sec) { return insights.dur(sec); }

// ------------------------------------------------------------ notifications

function notify(title, body) {
  if (!Notification.isSupported()) return;
  try {
    const n = new Notification({ title, body, silent: false });
    n.on('click', () => showPopup(true));
    n.show();
  } catch (e) { log('notification failed', e); }
}

function handleEvents(events) {
  const s = S();
  for (const e of events) {
    if (e.type === 'break') {
      notify('Time for a break', `You have been at the screen for ${dur(e.sessionSec)}. Stand up, stretch and rest your eyes for ${s.breakLengthMin} minutes.`);
    } else if (e.type === 'eye') {
      notify('Rest your eyes', 'Look at something 20 feet (6 m) away for 20 seconds.');
    } else if (e.type === 'limitWarn') {
      notify(`Screen time: ${Math.round(e.todaySec / e.limitSec * 100)}% of today's limit`, `You have used ${dur(e.todaySec)} of ${dur(e.limitSec)}. ${dur(e.limitSec - e.todaySec)} left.`);
    } else if (e.type === 'limit') {
      notify('Daily screen time limit reached', `You have used ${dur(e.todaySec)} today (your limit is ${dur(e.limitSec)}). Time to wrap up.`);
    } else if (e.type === 'late') {
      notify('Still on the screen?', 'It is getting late. Wrap up soon: screens late at night make it harder to fall asleep.');
    }
  }
}

// ------------------------------------------------------------------ tracking

function tick() {
  if (disposed) return;
  const now = Date.now();
  if (pausedUntil && pausedUntil <= now) { pausedUntil = 0; ctx.state.set({ pausedUntil: 0 }); }
  let idleSec = 0;
  try { idleSec = powerMonitor.getSystemIdleTime(); } catch { /* ignore */ }
  let us = 'normal';
  try { us = ctx.taskbar.userState(); } catch { /* ignore */ }
  const fg = foreground.available ? foreground.get() : null;
  const exe = fg ? fg.exe : (foreground.available ? 'unknown' : null);
  const { status, events } = tracker.step(now, {
    idleSec, locked: lockedFlag || us === 'locked', suspended: suspendedFlag, paused: pausedUntil > now,
    fullscreen: us === 'busy', exe, name: exe ? friendly(exe) : null, path: fg ? fg.path : '',
  });
  if (events.length) handleEvents(events);
  if (tracker.marksDirty) { tracker.marksDirty = false; ctx.state.set({ marks: tracker.marks }); }

  // Keep the widget current: every few seconds, or right away when the state changes.
  const sig = `${status.state}|${Math.floor(status.todaySec / 60)}|${Math.floor(status.sessionSec / 60)}`;
  if (sig !== lastState || now - lastWidgetPush > 6000) { lastState = sig; lastWidgetPush = now; pushWidget(); }
  if (popup && !popup.isDestroyed() && popup.isVisible()) pushPopup();
}

// ------------------------------------------------------------------- state

function limitSec(s = S()) { return s.limitEnabled && Number(s.limitHours) > 0 ? Number(s.limitHours) * 3600 : 0; }

function buildState(full = true) {
  const s = S();
  const st = tracker.status;
  const key = todayKey();
  const out = {
    now: Date.now(),
    theme: typeof ctx.theme === 'function' ? ctx.theme() : 'dark',
    state: st.state,
    away: st.away || 0,
    todaySec: store.total(key),
    sessionSec: st.sessionSec || 0,
    paused: pausedUntil > Date.now(),
    pausedUntil,
    pinned,
    settings: {
      widgetSecondLine: s.widgetSecondLine,
      breakEnabled: !!s.breakEnabled,
      breakSec: (Number(s.breakEveryMin) || 60) * 60,
      limitSec: limitSec(s),
      limitWarnPct: Number(s.limitWarnPct) || 80,
      idleMinutes: Number(s.idleMinutes) || 5,
      weekStart: s.weekStart,
      startHour: startHour(),
      trackApps: !!s.trackApps,
    },
    appsAvailable: foreground.available,
  };
  if (!full) return out;
  out.insights = insights.build({ store, status: st, S: s, now: Date.now(), todayKey: key, startHour: startHour() });
  out.since = store.data.created;
  return out;
}

function pushWidget() {
  if (disposed || !widget || !widget.win || widget.win.isDestroyed()) return;
  ctx.send(widget.win, 'state', buildState(false));
}
function pushPopup() {
  if (disposed || !popup || popup.isDestroyed()) return;
  ctx.send(popup, 'state', buildState(true));
}
function pushAll() { pushWidget(); if (popup && !popup.isDestroyed() && popup.isVisible()) pushPopup(); }

// ------------------------------------------------------------- series + icons

async function iconFor(exe) {
  if (iconCache.has(exe)) return iconCache.get(exe);
  let url = '';
  try {
    const meta = store.data.apps[exe];
    if (meta && meta.path && fs.existsSync(meta.path)) {
      const img = await app.getFileIcon(meta.path, { size: 'normal' });
      if (img && !img.isEmpty()) url = img.resize({ width: 32, height: 32 }).toDataURL();
    }
  } catch { url = ''; }
  iconCache.set(exe, url);
  return url;
}

async function seriesFor(view, anchor) {
  const s = S();
  const v = ['day', 'week', 'month', 'year'].includes(view) ? view : 'day';
  const out = store.series(v, Number(anchor) || Date.now(), { startHour: startHour(), weekStart: s.weekStart, now: Date.now() });
  const icons = {};
  for (const a of out.apps.list) { const u = await iconFor(a.exe); if (u) icons[a.exe] = u; }
  out.icons = icons;
  const now = Date.now();
  if (v === 'day') {
    out.prevDay = store.total(dayKey(new Date(new Date(out.t).getFullYear(), new Date(out.t).getMonth(), new Date(out.t).getDate() - 1)));
    if (out.isToday) {
      out.yesterdaySoFar = store.yesterdaySoFar(now, startHour());
      out.avg7 = store.recentAverage(out.key, 7);
    }
  } else {
    // The period before this one, so the popup can say "12% more than last week".
    const d = new Date(out.start);
    const before = v === 'week' ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 3)
      : v === 'month' ? new Date(d.getFullYear(), d.getMonth() - 1, 15) : new Date(d.getFullYear() - 1, 5, 15);
    const p = store.series(v, before.getTime(), { startHour: startHour(), weekStart: s.weekStart, now });
    out.prev = { total: p.total, avgPerDay: p.avgPerDay, daysWithData: p.daysWithData };
  }
  return out;
}

// -------------------------------------------------------------------- popup

function taskbarRect() {
  try { const r = ctx.taskbar.getRect(); if (r) return r; } catch { /* fall through */ }
  const d = screen.getPrimaryDisplay();
  const b = d.bounds, w = d.workArea;
  if (w.y > b.y) return { x: b.x, y: b.y, width: b.width, height: w.y - b.y, edge: 'top' };
  return { x: b.x, y: w.y + w.height, width: b.width, height: b.y + b.height - (w.y + w.height), edge: 'bottom' };
}

function anchorBounds() {
  if (widget && widget.win && !widget.win.isDestroyed() && widget.win.isVisible()) return widget.bounds();
  const tb = taskbarRect();
  return { x: tb.x + 200, y: tb.y, width: 100, height: tb.height };
}

function ensurePopup() {
  if (popup && !popup.isDestroyed()) return popup;
  popup = ctx.createWindow({
    width: POPUP_WIDTH, height: 640, show: false, frame: false, transparent: true, resizable: false,
    movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, focusable: true, backgroundColor: '#00000000',
    html: path.join(__dirname, 'ui', 'popup.html'),
  });
  popup.setAlwaysOnTop(true, 'pop-up-menu');
  popup.on('blur', () => { if (pinned) { lastBlurHide = Date.now(); hidePopup(); } });
  popup.on('closed', () => { popup = null; pinned = false; });
  popup.webContents.on('did-finish-load', () => pushPopup());
  return popup;
}

function placePopup(height) {
  if (!popup || popup.isDestroyed()) return;
  const h = Math.max(240, Math.round(height || popup.getBounds().height));
  if (widget && widget.win && !widget.win.isDestroyed() && widget.win.isVisible()) {
    // Core works out the spot: off the taskbar, or next to the widget when it lives on the desktop.
    const b = widget.popupBounds(POPUP_WIDTH, h, 6);
    popup.setBounds({ x: b.x, y: b.y, width: POPUP_WIDTH, height: b.height });
    return;
  }
  const wb = anchorBounds();
  const display = screen.getDisplayMatching(wb);
  const wa = display.workArea;
  const tb = taskbarRect();
  const hh = Math.min(h, wa.height - 16);
  const x = Math.min(Math.max(wa.x + 8, wb.x - 8), wa.x + wa.width - POPUP_WIDTH - 8);
  const top = (tb.edge || (tb.y <= display.bounds.y + 2 ? 'top' : 'bottom')) === 'top';
  const y = top ? Math.max(wa.y, tb.y + tb.height) + 6 : Math.min(wa.y + wa.height, tb.y) - hh - 6;
  popup.setBounds({ x: Math.round(x), y: Math.round(y), width: POPUP_WIDTH, height: hh });
}

function showPopup(pin = false) {
  ensurePopup();
  if (pin) pinned = true;
  placePopup();
  if (!popup.isVisible()) {
    popup.showInactive();
    pushPopup();
    ctx.send(popup, 'opening', {});
  }
  if (pin) popup.focus();
  startHoverPoll();
}

function hidePopup() {
  pinned = false;
  if (popup && !popup.isDestroyed() && popup.isVisible()) {
    ctx.send(popup, 'closing', {});
    setTimeout(() => { if (popup && !popup.isDestroyed() && !pinned) popup.hide(); }, 120);
  }
  stopHoverPoll();
}

function inside(p, r, pad = 0) {
  return p.x >= r.x - pad && p.x <= r.x + r.width + pad && p.y >= r.y - pad && p.y <= r.y + r.height + pad;
}

function startHoverPoll() {
  if (hoverPoll) return;
  outsideSince = 0;
  hoverPoll = setInterval(() => {
    if (!popup || popup.isDestroyed() || !popup.isVisible()) return stopHoverPoll();
    if (pinned) return;
    const p = screen.getCursorScreenPoint();
    const wb = anchorBounds();
    const pb = popup.getBounds();
    const bridge = { x: Math.min(wb.x, pb.x), y: Math.min(wb.y + wb.height, pb.y + pb.height), width: Math.max(wb.width, pb.width), height: Math.abs(pb.y - (wb.y + wb.height)) };
    if (inside(p, wb, 2) || inside(p, pb, 2) || inside(p, bridge, 0)) { outsideSince = 0; return; }
    if (!outsideSince) outsideSince = Date.now();
    if (Date.now() - outsideSince > 380) hidePopup();
  }, 90);
}

function stopHoverPoll() {
  if (hoverPoll) clearInterval(hoverPoll);
  hoverPoll = null;
}

// ------------------------------------------------------------------- actions

function setPause(minutes) {
  // minutes: > 0 pauses for that long, -1 until resumed, 0 resumes.
  pausedUntil = minutes === 0 ? 0 : minutes < 0 ? Number.MAX_SAFE_INTEGER : Date.now() + minutes * 60_000;
  ctx.state.set({ pausedUntil });
  tick();
  pushAll();
  return pausedUntil ? 'Screen time is paused' : 'Screen time is counting again';
}

async function exportCsv() {
  store.flush();
  const r = await dialog.showSaveDialog({
    title: 'Export screen time',
    defaultPath: path.join(os.homedir(), 'Documents', `screen-time-${dayKey(new Date())}.csv`),
    filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }],
  });
  if (r.canceled || !r.filePath) return 'Export cancelled';
  fs.writeFileSync(r.filePath, '﻿' + store.toCsv());
  shell.showItemInFolder(r.filePath);
  return 'Saved';
}

async function clearHistory() {
  const r = await dialog.showMessageBox({
    type: 'warning', buttons: ['Delete history', 'Cancel'], defaultId: 1, cancelId: 1,
    title: 'Delete screen time history', message: 'Delete all screen time history?',
    detail: 'Every day, week and month total and the app breakdown will be erased. This cannot be undone. Tip: export it first.',
  });
  if (r.response !== 0) return 'Nothing was deleted';
  store.clear();
  iconCache.clear();
  tracker.endSession(Date.now(), 0);
  pushAll();
  return 'History deleted';
}

// ----------------------------------------------------------------- lifecycle

function init(c) {
  ctx = c;
  disposed = false;
  lockedFlag = false; suspendedFlag = false; lastState = '';
  store = new ScreenStore(ctx.paths.userData);
  const st = persisted();
  pausedUntil = Number(st.pausedUntil) > Date.now() ? Number(st.pausedUntil) : 0;
  tracker = new Tracker(store, S, { ...(st.marks || {}) });
  store.prune(retention(), todayKey());
  log('foreground app detection:', foreground.available ? 'on' : 'off');

  widget = ctx.createWidget({ width: WIDGET_WIDTH, html: path.join(__dirname, 'ui', 'widget.html') });
  widget.win.webContents.on('did-finish-load', pushWidget);

  const ipc = ctx.ipc;
  ipc.handle('getState', () => buildState(true));
  ipc.handle('series', (view, anchor) => seriesFor(view, anchor));
  ipc.handle('openSettings', () => { hidePopup(); ctx.openSettings(ID); });
  ipc.handle('togglePause', () => setPause(pausedUntil > Date.now() ? 0 : -1));
  ipc.handle('togglePauseSetting', () => setPause(pausedUntil > Date.now() ? 0 : -1));
  ipc.handle('exportCsv', () => exportCsv());
  ipc.handle('openDataFolder', () => { store.flush(); shell.showItemInFolder(store.file); return 'Opened'; });
  ipc.handle('clearHistory', () => clearHistory());

  const onWidgetHover = (on) => {
    clearTimeout(showTimer);
    if (on) showTimer = setTimeout(() => showPopup(false), 220);
  };
  const onWidgetClick = () => {
    if (Date.now() - lastBlurHide < 400) return; // this click is what closed it
    if (popup && !popup.isDestroyed() && popup.isVisible() && pinned) hidePopup();
    else showPopup(true);
  };
  // Core tracks the cursor and the native mouse button, because the taskbar can swallow DOM events.
  const coreEvents = typeof widget.onHover === 'function' && typeof widget.onClick === 'function';
  if (coreEvents) { widget.onHover(onWidgetHover); widget.onClick(onWidgetClick); }
  const closeForMove = () => { clearTimeout(showTimer); hidePopup(); };
  if (typeof widget.onDrag === 'function') widget.onDrag(closeForMove);
  if (typeof widget.onPlace === 'function') widget.onPlace(closeForMove);
  ipc.on('hover', (where, on) => { if (!coreEvents && where === 'widget') onWidgetHover(on); });
  ipc.on('click', () => { if (!coreEvents) onWidgetClick(); });
  ipc.on('pin', (on) => { pinned = !!on; if (pinned && popup) popup.focus(); });
  ipc.on('close', () => hidePopup());
  ipc.on('resize', (h) => placePopup(h));

  ctx.settings.onChange((all, keys) => {
    const k = new Set(keys || []);
    if (k.has('retentionYears')) store.prune(Number(all.retentionYears) > 0 ? Number(all.retentionYears) : 0, todayKey());
    if (k.has('breakEveryMin') || k.has('breakEnabled')) tracker.nextBreak = null;
    pushAll();
  });
  if (ctx.onTheme) ctx.onTheme(() => pushAll());

  // Lock screen and sleep: time away is never counted, and ends the current session.
  const on = (ev, fn) => { try { powerMonitor.on(ev, fn); powerHandlers.push([ev, fn]); } catch { /* ignore */ } };
  on('lock-screen', () => { lockedFlag = true; });
  on('unlock-screen', () => { lockedFlag = false; });
  on('suspend', () => { suspendedFlag = true; });
  on('resume', () => { suspendedFlag = false; tracker.last = 0; });

  try {
    ctx.tray.addItems(() => {
      const today = store.total(todayKey());
      const paused = pausedUntil > Date.now();
      const items = [
        { label: `Screen time: ${dur(today)} today`, enabled: false },
        { label: 'Show screen time', click: () => showPopup(true) },
      ];
      if (paused) items.push({ label: pausedUntil > Date.now() + 365 * 86400_000 ? 'Resume screen time' : `Resume screen time (paused until ${new Date(pausedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})`, click: () => setPause(0) });
      else items.push({ label: 'Pause screen time', submenu: [
        { label: 'For 30 minutes', click: () => setPause(30) },
        { label: 'For 1 hour', click: () => setPause(60) },
        { label: 'For 2 hours', click: () => setPause(120) },
        { label: 'Until I resume it', click: () => setPause(-1) },
      ] });
      return items;
    });
  } catch { /* tray optional */ }

  tick();
  tickTimer = setInterval(tick, TICK_MS);
  flushTimer = setInterval(() => store.flush(), 10_000);
  pruneTimer = setInterval(() => store.prune(retention(), todayKey()), 6 * 3600_000);
}

function flush() { try { store && store.flush(); } catch { /* ignore */ } }

function dispose() {
  disposed = true;
  for (const t of [tickTimer, flushTimer, pruneTimer]) clearInterval(t);
  clearTimeout(showTimer);
  stopHoverPoll();
  for (const [ev, fn] of powerHandlers.splice(0)) { try { powerMonitor.removeListener(ev, fn); } catch { /* ignore */ } }
  try { store && store.flush(); } catch { /* ignore */ }
  if (popup && !popup.isDestroyed()) popup.destroy();
  popup = null;
}

module.exports = {
  id: ID, name: 'Screen time', order: 40, defaults, settingsSchema, init, dispose, flush,
  description: 'How long you really use the PC today, which apps take the time, week, month and year charts, break reminders and an optional daily limit.',
};
