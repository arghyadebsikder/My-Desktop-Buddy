'use strict';
// Planner: a to-do list and calendar in one. Quizzes, presentations, assignments, tasks and events with a
// deadline, as many reminders per item as you like (before, on a day, at an exact time; pop-up and/or Windows
// notification; asking again until you answer), repeats, subtasks, a month and week calendar, and a taskbar
// ring that counts down to the next deadline. Everything stays on this PC (%APPDATA%\My Desktop Buddy\planner.json).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Notification, powerMonitor, screen, shell, dialog, globalShortcut } = require('electron');
const { PlannerStore, KINDS } = require('./lib/store');
const D = require('./lib/dates');
const Rm = require('./lib/reminders');
const R = require('./lib/recur');
const E = require('./lib/engine');
const { parse } = require('./lib/parse');

const ID = 'planner';
const POPUP_W = 440;
const ALERT_W = 440;           // card width; the window adds room for the shadow
const WIDGET_WIDTH = 200;
const TICK_MS = 15_000;
const MAX_NAGS = 24;
const HOTKEY = 'CommandOrControl+Alt+P';
const KIND_LABEL = { task: 'Task', quiz: 'Quiz', exam: 'Exam', presentation: 'Presentation', assignment: 'Assignment', project: 'Project', meeting: 'Meeting', event: 'Event', other: 'Other' };

const defaults = {
  defaultReminders: 'standard',
  alertPosition: 'widget',
  alertSound: true,
  snoozeMinutes: 10,
  quietEnabled: false,
  quietFrom: '23:00',
  quietTo: '07:00',
  hotkeyEnabled: true,
  weekStart: 'mon',
  widgetLine: 'next',
  ringHorizonDays: 7,
};

const settingsSchema = [
  { type: 'section', label: 'New items' },
  { key: 'defaultReminders', label: 'Reminders a new item starts with', type: 'select', options: Rm.PRESETS.map((p) => ({ value: p, label: { none: 'None', basic: 'Just at the deadline', standard: 'Standard (a day before, 1 hour, 10 minutes)', thorough: 'Thorough (days ahead, then closer and closer)' }[p] })),
    help: 'You can change the reminders of every item, one by one, when you add or edit it. The planner window also has a button to apply a set to one item.' },

  { type: 'section', label: 'Reminders' },
  { key: 'alertPosition', label: 'Where reminder pop-ups appear', type: 'select', options: [
    { value: 'widget', label: 'Under the planner widget' }, { value: 'center', label: 'Middle of the screen' }, { value: 'right', label: 'Top right corner' }] },
  { key: 'alertSound', label: 'Play the Windows notification sound', type: 'boolean' },
  { key: 'snoozeMinutes', label: 'The Snooze button waits', type: 'select', options: [
    { value: 5, label: '5 minutes' }, { value: 10, label: '10 minutes' }, { value: 15, label: '15 minutes' }, { value: 30, label: '30 minutes' }, { value: 60, label: '1 hour' }],
    help: 'The small arrow next to it offers other times, including tomorrow morning.' },
  { key: 'quietEnabled', label: 'Quiet hours: no pop-ups, only silent notifications', type: 'boolean', help: 'Reminders are never skipped; during quiet hours they arrive as a silent Windows notification instead of a pop-up.' },
  { key: 'quietFrom', label: 'Quiet from', type: 'time', showIf: { quietEnabled: true } },
  { key: 'quietTo', label: 'Quiet until', type: 'time', showIf: { quietEnabled: true } },
  { key: 'hotkeyEnabled', label: 'Quick add shortcut: Ctrl + Alt + P', type: 'boolean', help: 'Press it anywhere to type "quiz friday 3pm" and add it in a second.' },

  { type: 'section', label: 'Widget' },
  { key: 'widgetLine', label: 'Widget text shows', type: 'select', options: [
    { value: 'next', label: 'The next deadline' }, { value: 'today', label: 'How many things are due today' }] },
  { key: 'ringHorizonDays', label: 'The outer ring fills over the last', type: 'select', options: [
    { value: 1, label: '1 day' }, { value: 3, label: '3 days' }, { value: 7, label: '7 days' }, { value: 14, label: '14 days' }, { value: 30, label: '30 days' }],
    help: 'Outer ring: time until the next deadline (full = it is due). Inner ring: how much of today\'s list is done.' },
  { key: 'weekStart', label: 'Week starts on', type: 'select', options: [
    { value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }, { value: 'sat', label: 'Saturday' }] },

  { type: 'section', label: 'Your data' },
  { type: 'action', label: 'Open the planner window', button: 'Open planner', action: 'openPlanner', primary: true },
  { type: 'action', label: 'Save everything as a calendar file (.ics) for Google Calendar, Outlook and others', button: 'Export .ics…', action: 'exportIcs' },
  { type: 'action', label: 'Save everything as a spreadsheet (CSV)', button: 'Export CSV…', action: 'exportCsv' },
  { type: 'action', label: 'Open the folder where the planner is saved', button: 'Open folder', action: 'openDataFolder' },
  { type: 'action', label: 'Move all finished items to the trash', button: 'Clean up…', action: 'deleteDone' },
  { type: 'action', label: 'Delete the whole planner', button: 'Delete all…', action: 'clearAll' },
];

let ctx = null;
let widget = null;
let popup = null;
let appWin = null;
let alertWin = null;
let store = null;
let disposed = false;
let tickTimer = null;
let flushTimer = null;
let hoverPoll = null;
let showTimer = null;
let pinned = false;
let outsideSince = 0;
let lastBlurHide = 0;
let lastWidgetSig = '';
let lastWidgetPush = 0;
let pendingOpen = null;
let lastUndo = null;
let hotkeyOn = false;
let alertHideTimer = null;
const waiting = new Map();       // key -> reminder that went off and has not been answered
const notes = new Set();         // keep notification objects alive until they are clicked or closed
const powerHandlers = [];

const S = () => ({ ...defaults, ...(ctx.settings.get() || {}) });
const log = (...a) => { try { ctx.log(...a); } catch { /* ignore */ } };
const keyOf = (itemId, remId) => `${itemId}|${remId}`;
const kindName = (k) => KIND_LABEL[k] || 'Task';

// ------------------------------------------------------------------ state

function summary() { return E.summary(store.all(), Date.now(), { horizonDays: Number(S().ringHorizonDays) || 7 }); }

function waitingList() {
  const out = [];
  for (const w of waiting.values()) {
    const it = store.get(w.itemId);
    if (!it || it.done || it.deleted) continue;
    out.push({ key: w.key, itemId: w.itemId, remId: w.remId, label: w.label, popup: w.popup, firedAt: w.firedAt, title: it.title, kind: it.kind, date: it.date, time: it.time, due: D.dueMs(it), priority: it.priority });
  }
  return out.sort((a, b) => a.firedAt - b.firedAt);
}

function presetsFor() {
  const o = {};
  for (const p of Rm.PRESETS) o[p] = { timed: Rm.preset(p, true), allDay: Rm.preset(p, false) };
  return o;
}

function fullState() {
  const s = S();
  return {
    now: Date.now(),
    theme: typeof ctx.theme === 'function' ? ctx.theme() : 'dark',
    items: store.all(),
    trash: store.trash(),
    summary: summary(),
    waiting: waitingList(),
    kinds: KINDS,
    presets: presetsFor(),
    settings: { weekStart: s.weekStart, defaultReminders: s.defaultReminders, snoozeMinutes: Number(s.snoozeMinutes) || 10, widgetLine: s.widgetLine, hotkey: !!s.hotkeyEnabled },
  };
}

function widgetState() {
  const s = S();
  return { theme: typeof ctx.theme === 'function' ? ctx.theme() : 'dark', summary: summary(), waiting: waitingList().length, settings: { widgetLine: s.widgetLine } };
}

const alive = (w) => w && !w.isDestroyed();
function pushWidget() { if (disposed || !widget || !alive(widget.win)) return; ctx.send(widget.win, 'state', widgetState()); }
function pushWindows() {
  if (disposed) return;
  const st = fullState();
  if (alive(popup) && popup.isVisible()) ctx.send(popup, 'state', st);
  if (alive(appWin)) ctx.send(appWin, 'state', st);
  if (alive(alertWin)) ctx.send(alertWin, 'alerts', { alerts: waitingList().filter((a) => a.popup), now: Date.now(), theme: st.theme, snoozeMinutes: st.settings.snoozeMinutes });
}
function pushAll() { lastWidgetSig = ''; pushWidget(); pushWindows(); updateAlertWindow(); }

// ---------------------------------------------------------- notifications

function inQuiet(now = Date.now()) {
  const s = S();
  if (!s.quietEnabled || !D.isTime(s.quietFrom) || !D.isTime(s.quietTo)) return false;
  const d = new Date(now), cur = `${D.pad(d.getHours())}:${D.pad(d.getMinutes())}`;
  return s.quietFrom <= s.quietTo ? cur >= s.quietFrom && cur < s.quietTo : cur >= s.quietFrom || cur < s.quietTo;
}

function whenText(it, now = Date.now()) {
  const due = D.dueMs(it);
  if (due == null) return 'No deadline';
  const rel = D.rel(due, now);
  return `${D.whenLabel(it, now)}${it.time ? ` (${rel})` : ''}`;
}

function notify(title, body, { silent = false, itemId = null } = {}) {
  if (!Notification.isSupported()) return;
  try {
    const n = new Notification({ title, body, silent: silent || !S().alertSound });
    notes.add(n);
    const drop = () => notes.delete(n);
    n.on('click', () => { drop(); openApp(itemId ? { itemId } : {}); });
    n.on('close', drop);
    n.show();
    setTimeout(drop, 10 * 60_000).unref?.();
  } catch (e) { log('notification failed', e); }
}

function notifyReminder(it, label, quiet) {
  notify(`${kindName(it.kind)}: ${it.title}`.slice(0, 120), `${label}. ${whenText(it)}`, { silent: quiet, itemId: it.id });
}

// -------------------------------------------------------------- reminders

function fireAlerts(alerts, now) {
  const quiet = inQuiet(now);
  const busy = (() => { try { return ctx.taskbar.userState() !== 'normal'; } catch { return false; } })();
  const notices = [];
  for (const a of alerts) {
    const { item: it, rem } = a;
    if (!store.markFired(it.id, rem.id, a.at)) continue;
    const label = a.snoozed ? 'Snoozed reminder' : Rm.describe(rem);
    const wantsPopup = rem.style === 'popup' || rem.style === 'both';
    const wantsNote = rem.style === 'notification' || rem.style === 'both';
    // A full screen app or a locked PC never gets a pop-up on top of it: the notification (which Windows holds back
    // during Focus Assist) is sent instead, and the pop-up waits in the list until the PC is free again.
    if (wantsNote || (wantsPopup && (quiet || busy))) notices.push({ it, label, quiet: quiet || (wantsPopup && !wantsNote) && quiet });
    const key = keyOf(it.id, rem.id);
    waiting.set(key, { key, itemId: it.id, remId: rem.id, label, popup: wantsPopup && !quiet, firedAt: now, nag: rem.nag || 0, nextNag: rem.nag ? now + rem.nag * D.MIN : 0, nags: 0, style: rem.style });
  }
  if (notices.length > 3) notify(`${notices.length} reminders`, notices.slice(0, 4).map((n) => n.it.title).join(', ') + (notices.length > 4 ? ', ...' : ''), { silent: notices.every((n) => n.quiet) });
  else for (const n of notices) notifyReminder(n.it, n.label, n.quiet);
}

function runNags(now) {
  for (const w of waiting.values()) {
    const it = store.get(w.itemId);
    if (!it || it.done || it.deleted) { waiting.delete(w.key); continue; }
    if (!w.nag || !w.nextNag || now < w.nextNag) continue;
    if (w.nags >= MAX_NAGS) { w.nextNag = 0; continue; }
    w.nags++; w.nextNag = now + w.nag * D.MIN;
    if (w.style !== 'popup') notifyReminder(it, `${w.label} · still waiting`, inQuiet(now));
    if (alive(alertWin) && alertWin.isVisible()) ctx.send(alertWin, 'nudge', {});
    else if (w.popup) { /* shown again by updateAlertWindow */ w.reshow = true; }
  }
}

function acknowledge(key) { waiting.delete(key); }
function acknowledgeItem(itemId) { for (const [k, w] of [...waiting]) if (w.itemId === itemId) waiting.delete(k); }

function snoozeUntil(opt, now = Date.now()) {
  if (opt === 'tomorrow') return D.atMs(D.addDays(D.todayKey(now), 1), '09:00');
  if (opt === 'tonight') { const t = D.atMs(D.todayKey(now), '20:00'); return t > now + 30 * D.MIN ? t : now + 2 * D.HOUR; }
  const m = Number(opt);
  return now + (m > 0 ? m : 10) * D.MIN;
}

// ------------------------------------------------------------ alert window

function alertBounds(h) {
  const w = ALERT_W + 40;
  const wa = screen.getPrimaryDisplay().workArea;
  const pos = S().alertPosition;
  const height = Math.round(Math.min(h, wa.height - 24));
  if (pos === 'center') return { x: Math.round(wa.x + wa.width / 2 - w / 2), y: Math.round(wa.y + wa.height / 2 - height / 2 - 60), width: w, height };
  if (pos === 'right') return { x: wa.x + wa.width - w - 6, y: wa.y + 6, width: w, height };
  if (widget && alive(widget.win)) { const b = widget.popupBounds(w, height, 2); return { x: Math.max(wa.x, b.x - 12), y: b.y, width: w, height: b.height }; }
  return { x: wa.x + 12, y: wa.y + 6, width: w, height };
}

function ensureAlertWindow() {
  if (alive(alertWin)) return alertWin;
  alertWin = ctx.createWindow({
    width: ALERT_W + 40, height: 220, show: false, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    focusable: true, backgroundColor: '#00000000', html: path.join(__dirname, 'ui', 'alert.html'),
  });
  alertWin.setAlwaysOnTop(true, 'screen-saver');
  alertWin.on('closed', () => { alertWin = null; });
  alertWin.webContents.on('did-finish-load', () => pushWindows());
  return alertWin;
}

function placeAlert(h) {
  if (!alive(alertWin)) return;
  const b = alertBounds(h || alertWin.getBounds().height);
  alertWin.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: b.width, height: Math.round(b.height) });
}

function updateAlertWindow() {
  if (disposed) return;
  const list = waitingList().filter((a) => a.popup);
  const free = (() => { try { return ctx.taskbar.userState() === 'normal'; } catch { return true; } })();
  if (!list.length) {
    if (alive(alertWin) && alertWin.isVisible()) {
      ctx.send(alertWin, 'closing', {});
      clearTimeout(alertHideTimer);
      alertHideTimer = setTimeout(() => { if (alive(alertWin) && !waitingList().some((a) => a.popup)) alertWin.hide(); }, 260);
    }
    return;
  }
  if (!free && !(alive(alertWin) && alertWin.isVisible())) return; // wait until the PC is free
  clearTimeout(alertHideTimer);
  const w = ensureAlertWindow();
  const show = () => {
    if (!alive(w)) return;
    placeAlert();
    ctx.send(w, 'alerts', { alerts: list, now: Date.now(), theme: typeof ctx.theme === 'function' ? ctx.theme() : 'dark', snoozeMinutes: Number(S().snoozeMinutes) || 10 });
    if (!w.isVisible()) { w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); ctx.send(w, 'opening', {}); }
    w.moveTop();
  };
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', show); else show();
  for (const a of waiting.values()) a.reshow = false;
}

// -------------------------------------------------------------- the planner window

function windowBg() { return (typeof ctx.theme === 'function' ? ctx.theme() : 'dark') === 'light' ? '#f6f6f8' : '#1b1c20'; }

function openApp(opts = {}) {
  hidePopup();
  if (!alive(appWin)) {
    appWin = ctx.createWindow({
      width: 1240, height: 800, minWidth: 940, minHeight: 620, show: false, frame: true, transparent: false, resizable: true,
      title: 'Planner · My Desktop Buddy', autoHideMenuBar: true, backgroundColor: windowBg(), skipTaskbar: false,
      html: path.join(__dirname, 'ui', 'app.html'),
    });
    try { appWin.setMenuBarVisibility(false); } catch { /* ignore */ }
    appWin.on('closed', () => { appWin = null; });
    appWin.once('ready-to-show', () => { if (alive(appWin)) { appWin.show(); appWin.focus(); } });
    appWin.webContents.on('did-finish-load', () => {
      ctx.send(appWin, 'state', fullState());
      if (pendingOpen) { ctx.send(appWin, 'open', pendingOpen); pendingOpen = null; }
    });
    pendingOpen = opts;
    return;
  }
  if (appWin.isMinimized()) appWin.restore();
  appWin.show(); appWin.focus();
  ctx.send(appWin, 'state', fullState());
  ctx.send(appWin, 'open', opts);
}

// -------------------------------------------------------------- hover popup

function anchorBounds() {
  if (widget && alive(widget.win) && widget.win.isVisible()) return widget.bounds();
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + 200, y: wa.y, width: 100, height: 40 };
}

function ensurePopup() {
  if (alive(popup)) return popup;
  popup = ctx.createWindow({
    width: POPUP_W, height: 640, show: false, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    focusable: true, backgroundColor: '#00000000', html: path.join(__dirname, 'ui', 'popup.html'),
  });
  popup.setAlwaysOnTop(true, 'pop-up-menu');
  popup.on('blur', () => { if (pinned) { lastBlurHide = Date.now(); hidePopup(); } });
  popup.on('closed', () => { popup = null; pinned = false; });
  popup.webContents.on('did-finish-load', () => ctx.send(popup, 'state', fullState()));
  return popup;
}

function placePopup(height) {
  if (!alive(popup)) return;
  const h = Math.max(260, Math.round(height || popup.getBounds().height));
  if (widget && alive(widget.win) && widget.win.isVisible()) {
    const b = widget.popupBounds(POPUP_W, h, 6);
    popup.setBounds({ x: b.x, y: b.y, width: POPUP_W, height: b.height });
    return;
  }
  const wa = screen.getPrimaryDisplay().workArea;
  popup.setBounds({ x: wa.x + 12, y: wa.y + 6, width: POPUP_W, height: Math.min(h, wa.height - 16) });
}

function showPopup(pin = false, focusAdd = false) {
  ensurePopup();
  if (pin) pinned = true;
  placePopup();
  if (!popup.isVisible()) {
    popup.showInactive();
    ctx.send(popup, 'state', fullState());
    ctx.send(popup, 'opening', { focusAdd });
  } else if (focusAdd) ctx.send(popup, 'opening', { focusAdd });
  if (pin) popup.focus();
  startHoverPoll();
}

function hidePopup() {
  pinned = false;
  if (alive(popup) && popup.isVisible()) {
    ctx.send(popup, 'closing', {});
    setTimeout(() => { if (alive(popup) && !pinned) popup.hide(); }, 120);
  }
  stopHoverPoll();
}

const inside = (p, r, pad = 0) => p.x >= r.x - pad && p.x <= r.x + r.width + pad && p.y >= r.y - pad && p.y <= r.y + r.height + pad;

function startHoverPoll() {
  if (hoverPoll) return;
  outsideSince = 0;
  hoverPoll = setInterval(() => {
    if (!alive(popup) || !popup.isVisible()) return stopHoverPoll();
    if (pinned) return;
    const p = screen.getCursorScreenPoint();
    const wb = anchorBounds(), pb = popup.getBounds();
    const bridge = { x: Math.min(wb.x, pb.x), y: Math.min(wb.y + wb.height, pb.y + pb.height), width: Math.max(wb.width, pb.width), height: Math.abs(pb.y - (wb.y + wb.height)) };
    if (inside(p, wb, 2) || inside(p, pb, 2) || inside(p, bridge, 0)) { outsideSince = 0; return; }
    if (!outsideSince) outsideSince = Date.now();
    if (Date.now() - outsideSince > 380) hidePopup();
  }, 90);
}
function stopHoverPoll() { if (hoverPoll) clearInterval(hoverPoll); hoverPoll = null; }

// -------------------------------------------------------------- the tick

function tick() {
  if (disposed) return;
  const now = Date.now();
  const alerts = E.dueAlerts(store.all(), now);
  if (alerts.length) { fireAlerts(alerts, now); pushAll(); }
  runNags(now);
  if (waitingList().some((a) => a.popup && (a.reshow || !alive(alertWin) || !alertWin.isVisible()))) updateAlertWindow();
  const sm = summary();
  const sig = JSON.stringify([sm.open, sm.overdue, sm.dueToday, sm.doneToday, sm.next && sm.next.id, Math.floor(now / 60_000), waiting.size]);
  if (sig !== lastWidgetSig || now - lastWidgetPush > 30_000) { lastWidgetSig = sig; lastWidgetPush = now; pushWidget(); if (alive(popup) && popup.isVisible()) ctx.send(popup, 'state', fullState()); }
}

// -------------------------------------------------------------- IPC actions

function addFromText(text) {
  const p = parse(text, Date.now());
  const hasTime = !!p.time;
  const raw = { title: p.title, kind: p.kind || 'task', date: p.date, time: p.time, priority: p.priority, tags: p.tags, repeat: p.repeat, reminders: p.date ? Rm.preset(S().defaultReminders, hasTime) : [] };
  return store.upsert(raw);
}

function saveItem(raw) {
  const it = store.upsert(raw);
  pushAll();
  return it;
}

function doneItem(id, done) {
  const r = store.setDone(id, !!done);
  if (!r) return null;
  if (done) { lastUndo = { id, before: r.before, at: Date.now() }; acknowledgeItem(id); } else lastUndo = null;
  pushAll();
  return { item: r.item, advanced: r.advanced, nextDate: r.advanced ? r.item.date : null };
}

function undoDone() {
  if (!lastUndo || Date.now() - lastUndo.at > 10 * 60_000) return null;
  const it = store.restoreSnapshot(lastUndo.before);
  lastUndo = null;
  pushAll();
  return it;
}

async function confirm(message, detail, button = 'Delete') {
  const parent = alive(appWin) ? appWin : undefined;
  const r = await dialog.showMessageBox(parent, { type: 'warning', buttons: [button, 'Cancel'], defaultId: 1, cancelId: 1, title: 'Planner', message, detail });
  return r.response === 0;
}

async function saveTextFile(title, defName, filter, text) {
  store.flush();
  const r = await dialog.showSaveDialog({ title, defaultPath: path.join(os.homedir(), 'Documents', defName), filters: [filter] });
  if (r.canceled || !r.filePath) return 'Export cancelled';
  fs.writeFileSync(r.filePath, '﻿' + text);
  shell.showItemInFolder(r.filePath);
  return 'Saved';
}

function registerHotkey() {
  const want = !!S().hotkeyEnabled;
  if (want && !hotkeyOn) { try { hotkeyOn = globalShortcut.register(HOTKEY, () => showPopup(true, true)); } catch { hotkeyOn = false; } if (!hotkeyOn) log('could not register', HOTKEY); }
  else if (!want && hotkeyOn) { try { globalShortcut.unregister(HOTKEY); } catch { /* ignore */ } hotkeyOn = false; }
}

// -------------------------------------------------------------- lifecycle

function init(c) {
  ctx = c;
  disposed = false;
  store = new PlannerStore(ctx.paths.userData);
  waiting.clear();
  lastWidgetSig = '';

  widget = ctx.createWidget({ width: WIDGET_WIDTH, html: path.join(__dirname, 'ui', 'widget.html') });
  widget.win.webContents.on('did-finish-load', pushWidget);

  const ipc = ctx.ipc;
  ipc.handle('getState', () => fullState());
  ipc.handle('parse', (text) => parse(String(text || ''), Date.now()));
  ipc.handle('quickAdd', (text) => { const it = addFromText(String(text || '')); pushAll(); return it; });
  ipc.handle('save', (raw) => saveItem(raw));
  ipc.handle('setDone', (id, done) => doneItem(id, done));
  ipc.handle('undoDone', () => undoDone());
  ipc.handle('toggleSubtask', (id, subId, done) => { const it = store.toggleSubtask(id, subId, done); pushAll(); return it; });
  ipc.handle('trash', (id) => { const it = store.trashItem(id); acknowledgeItem(id); pushAll(); return it; });
  ipc.handle('restore', (id) => { const it = store.restoreItem(id); pushAll(); return it; });
  ipc.handle('deleteForever', async (ids) => {
    const list = (Array.isArray(ids) ? ids : []).filter((i) => store.get(i) && store.get(i).deleted);
    if (!list.length) return 0;
    if (!(await confirm(list.length === 1 ? 'Delete this item forever?' : `Delete ${list.length} items forever?`, 'This cannot be undone.', 'Delete forever'))) return 0;
    const n = store.deleteForever(list); pushAll(); return n;
  });
  ipc.handle('snooze', (itemId, remId, opt) => { const until = snoozeUntil(opt); store.snooze(itemId, remId, until); acknowledge(keyOf(itemId, remId)); pushAll(); return until; });
  ipc.handle('dismiss', (key) => { acknowledge(key); pushAll(); return true; });
  ipc.handle('dismissAll', () => { waiting.clear(); pushAll(); return true; });
  ipc.handle('openApp', (opts) => { openApp(opts || {}); return true; });
  ipc.handle('openSettings', () => { hidePopup(); ctx.openSettings(ID); });
  ipc.handle('openPlanner', () => { openApp({}); return 'Opened'; });
  ipc.handle('exportIcs', () => saveTextFile('Export planner', `planner-${D.todayKey()}.ics`, { name: 'Calendar file', extensions: ['ics'] }, store.toIcs()).then((r) => r));
  ipc.handle('exportCsv', () => saveTextFile('Export planner', `planner-${D.todayKey()}.csv`, { name: 'CSV spreadsheet', extensions: ['csv'] }, store.toCsv()));
  ipc.handle('openDataFolder', () => { store.flush(); shell.showItemInFolder(store.file); return 'Opened'; });
  ipc.handle('deleteDone', async () => {
    const n = store.all().filter((i) => i.done && !i.repeat).length;
    if (!n) return 'Nothing is finished yet';
    if (!(await confirm(`Move ${n} finished item${n === 1 ? '' : 's'} to the trash?`, 'They stay in the trash until you delete them forever.', 'Move to trash'))) return 'Nothing was moved';
    store.deleteDone(); pushAll(); return `${n} moved to the trash`;
  });
  ipc.handle('clearAll', async () => {
    const n = store.all(true).length;
    if (!n) return 'The planner is already empty';
    if (!(await confirm(`Delete the whole planner (${n} items)?`, 'Every item, including finished ones and the trash, will be erased, with its backups. This cannot be undone. Tip: export it first.', 'Delete everything'))) return 'Nothing was deleted';
    store.clear(); waiting.clear(); pushAll(); return 'Planner deleted';
  });
  ipc.on('resizePopup', (h) => placePopup(h));
  ipc.on('resizeAlert', (h) => { if (alive(alertWin)) placeAlert(Math.max(120, Math.min(Number(h) || 220, 700))); });
  ipc.on('pin', (on) => { pinned = !!on; if (pinned && alive(popup)) popup.focus(); });
  ipc.on('closePopup', () => hidePopup());

  const onWidgetHover = (on) => { clearTimeout(showTimer); if (on) showTimer = setTimeout(() => showPopup(false), 220); };
  const onWidgetClick = () => {
    if (Date.now() - lastBlurHide < 400) return;
    clearTimeout(showTimer);
    openApp({});
  };
  const coreEvents = typeof widget.onHover === 'function' && typeof widget.onClick === 'function';
  if (coreEvents) { widget.onHover(onWidgetHover); widget.onClick(onWidgetClick); }
  const closeForMove = () => { clearTimeout(showTimer); hidePopup(); };
  if (typeof widget.onDrag === 'function') widget.onDrag(closeForMove);
  if (typeof widget.onPlace === 'function') widget.onPlace(closeForMove);
  ipc.on('hover', (where, on) => { if (!coreEvents && where === 'widget') onWidgetHover(on); });
  ipc.on('click', () => { if (!coreEvents) onWidgetClick(); });

  ctx.settings.onChange((all, keys) => {
    const k = new Set(keys || []);
    if (k.has('hotkeyEnabled')) registerHotkey();
    if (k.has('alertPosition') && alive(alertWin) && alertWin.isVisible()) placeAlert();
    pushAll();
  });
  if (ctx.onTheme) ctx.onTheme(() => pushAll());

  try { const on = (ev, fn) => { powerMonitor.on(ev, fn); powerHandlers.push([ev, fn]); }; on('resume', () => setTimeout(tick, 2500)); on('unlock-screen', () => setTimeout(tick, 1000)); } catch { /* ignore */ }

  try {
    ctx.tray.addItems(() => {
      const sm = summary();
      const items = [];
      if (sm.overdue) items.push({ label: `${sm.overdue} overdue`, enabled: false });
      if (sm.next) items.push({ label: `Next: ${sm.next.title.slice(0, 40)} (${D.rel(sm.next.due, Date.now())})`, enabled: false });
      items.push({ label: 'Open planner', click: () => openApp({}) });
      items.push({ label: 'Add a task…', click: () => showPopup(true, true) });
      return items;
    });
  } catch { /* tray optional */ }

  registerHotkey();
  tick();
  tickTimer = setInterval(tick, TICK_MS);
  flushTimer = setInterval(() => store.flush(), 10_000);
}

function flush() { try { store && store.flush(); } catch { /* ignore */ } }

function dispose() {
  disposed = true;
  for (const t of [tickTimer, flushTimer]) clearInterval(t);
  clearTimeout(showTimer); clearTimeout(alertHideTimer);
  stopHoverPoll();
  if (hotkeyOn) { try { globalShortcut.unregister(HOTKEY); } catch { /* ignore */ } hotkeyOn = false; }
  for (const [ev, fn] of powerHandlers.splice(0)) { try { powerMonitor.removeListener(ev, fn); } catch { /* ignore */ } }
  try { store && store.flush(); } catch { /* ignore */ }
  for (const w of [popup, appWin, alertWin]) if (alive(w)) w.destroy();
  popup = appWin = alertWin = null;
}

module.exports = {
  id: ID, name: 'Planner', order: 50, defaults, settingsSchema, init, dispose, flush, _tick: tick, _waiting: () => waitingList(),
  description: 'To-do list and calendar in one: deadlines for quizzes, presentations, assignments and tasks, with as many reminders as you want for each.',
};
