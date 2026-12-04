'use strict';
// Internet speed monitor: live download / upload speed on the taskbar, a popup
// with a live chart, data usage history (kept for up to 10 years), summaries,
// a monthly data plan tracker, alerts and a speed test.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Notification, screen, shell, dialog } = require('electron');
const { createBackend } = require('./lib/counters');
const { UsageHistory, dayKey, addDays, startOfDay } = require('./lib/history');
const { runSpeedTest } = require('./lib/speedtest');
const F = require('./ui/common');

const ID = 'net-speed';
const POPUP_WIDTH = 460;
const LIVE_KEEP_MS = 3600_000;

const defaults = {
  enabled: true,
  adapter: 'auto',
  refreshMs: 1000,
  unitSystem: 'bytes',
  unitBase: 'auto',
  unitScale: 'auto',
  decimals: 'auto',
  smoothing: 2,
  widgetLayout: 'stacked',
  widgetLabels: 'arrows',
  widgetColorMode: 'icons',
  downColor: '#3d9bf5',
  upColor: '#d9843a',
  widgetGraph: 'behind',
  widgetFontSize: 12,
  widgetRing: true,
  idleKB: 1,
  weekStart: 'mon',
  capEnabled: false,
  capGB: 100,
  capCycleDay: 1,
  capWarnPct: 80,
  capCounts: 'both',
  dailyAlertGB: 0,
  notifyConnection: false,
  retentionYears: 0, // 0 = keep forever
  retentionMigrated: false,
};

const settingsSchema = [
  { type: 'section', label: 'Network adapter' },
  { key: 'adapter', label: 'Measure', type: 'select', optionsFrom: 'adapterOptions',
    options: [{ value: 'auto', label: 'Automatic' }, { value: 'all', label: 'All adapters, incl. VPN' }],
    help: 'Automatic adds up your connected Wi-Fi, Ethernet and mobile adapters. VPN and virtual adapters are left out because they carry the same traffic a second time. You can also pick one adapter.' },

  { type: 'section', label: 'Units' },
  { key: 'unitSystem', label: 'Show speed in', type: 'select', options: [
    { value: 'bytes', label: 'Bytes (KB/s, MB/s)' }, { value: 'bits', label: 'Bits (Kbps, Mbps)' }],
    help: 'Internet plans and speed tests use bits. Windows and browsers use bytes. 1 byte = 8 bits.' },
  { key: 'unitBase', label: 'Kilo means', type: 'select', options: [
    { value: 'auto', label: 'Automatic' }, { value: 1024, label: '1024 (like Windows)' }, { value: 1000, label: '1000 (like ISPs)' }],
    help: 'Automatic uses 1024 for bytes and 1000 for bits. Also used for data totals such as GB per day.' },
  { key: 'unitScale', label: 'Unit size', type: 'select', options: [
    { value: 'auto', label: 'Automatic' }, { value: 'K', label: 'Always kilo (KB/s, Kbps)' }, { value: 'M', label: 'Always mega (MB/s, Mbps)' }, { value: 'G', label: 'Always giga (GB/s, Gbps)' }],
    help: 'Automatic switches between KB/s, MB/s and GB/s as the speed changes.' },
  { key: 'decimals', label: 'Decimal places', type: 'select', options: [
    { value: 'auto', label: 'Automatic' }, { value: 0, label: 'None (12)' }, { value: 1, label: 'One (12.3)' }, { value: 2, label: 'Two (12.34)' }] },

  { type: 'section', label: 'Refresh' },
  { key: 'refreshMs', label: 'Update the speed every', type: 'select', options: [
    { value: 500, label: 'Half a second' }, { value: 1000, label: '1 second' }, { value: 2000, label: '2 seconds' }, { value: 3000, label: '3 seconds' }, { value: 5000, label: '5 seconds' }] },
  { key: 'smoothing', label: 'Smoothing', type: 'select', options: [
    { value: 1, label: 'Off' }, { value: 2, label: 'Light' }, { value: 3, label: 'Medium' }, { value: 5, label: 'Strong' }],
    help: 'Averages the last 2, 3 or 5 readings so the numbers jump around less. Off shows every raw reading.' },

  { type: 'section', label: 'Widget' },
  { key: 'enabled', label: 'Show the speed widget', type: 'boolean', help: 'When it is hidden, data usage is still counted. To turn Internet speed off completely, use Settings > General > Features.' },
  { key: 'widgetLayout', label: 'Layout', type: 'select', options: [
    { value: 'stacked', label: 'Download above upload' }, { value: 'inline', label: 'Side by side' },
    { value: 'down', label: 'Download only' }, { value: 'up', label: 'Upload only' }, { value: 'total', label: 'Combined total' }] },
  { key: 'widgetLabels', label: 'Labels', type: 'select', options: [
    { value: 'arrows', label: 'Arrows (↓ ↑)' }, { value: 'letters', label: 'Letters (D U)' }, { value: 'none', label: 'None' }] },
  { key: 'widgetColorMode', label: 'Use colors for', type: 'select', options: [
    { value: 'icons', label: 'Arrows only' }, { value: 'text', label: 'Arrows and numbers' }, { value: 'mono', label: 'Nothing (plain text)' }] },
  { key: 'downColor', label: 'Download color', type: 'color', help: 'Used on the taskbar and in every chart.' },
  { key: 'upColor', label: 'Upload color', type: 'color' },
  { key: 'widgetGraph', label: 'Mini graph', type: 'select', options: [
    { value: 'behind', label: 'Behind the numbers' }, { value: 'side', label: 'Next to the numbers' }, { value: 'off', label: 'Off' }],
    help: 'A small graph of the last 40 readings.' },
  { key: 'widgetRing', label: 'Show a ring', type: 'boolean', help: 'A round gauge next to the numbers: it fills clockwise from the top as the connection gets busier. With a monthly data limit turned on, an outer ring also shows how much of the limit is used.' },
  { key: 'widgetFontSize', label: 'Text size', type: 'number', min: 10, max: 16, step: 1, unit: 'px' },
  { key: 'idleKB', label: 'Dim the number when slower than', type: 'number', min: 0, max: 10000, step: 1, unit: 'KB/s', help: '0 never dims.' },

  { type: 'section', label: 'Data plan' },
  { key: 'capEnabled', label: 'Track a monthly data limit', type: 'boolean', help: 'For metered or capped connections. Shows how much is left in the popup and warns you before you run out.' },
  { key: 'capGB', label: 'Monthly limit', type: 'number', min: 1, max: 100000, step: 1, unit: 'GB', showIf: { capEnabled: true } },
  { key: 'capCycleDay', label: 'Billing month starts on day', type: 'number', min: 1, max: 28, step: 1, showIf: { capEnabled: true } },
  { key: 'capCounts', label: 'Count', type: 'select', showIf: { capEnabled: true }, options: [
    { value: 'both', label: 'Download and upload' }, { value: 'down', label: 'Download only' }] },
  { key: 'capWarnPct', label: 'Warn me at', type: 'number', min: 10, max: 100, step: 5, unit: '%', showIf: { capEnabled: true } },

  { type: 'section', label: 'Alerts' },
  { key: 'dailyAlertGB', label: 'Tell me when today\'s usage passes', type: 'number', min: 0, max: 10000, step: 1, unit: 'GB', help: '0 turns it off.' },
  { key: 'notifyConnection', label: 'Tell me when the internet disconnects and comes back', type: 'boolean' },

  { type: 'section', label: 'Popup and history' },
  { key: 'weekStart', label: 'Week starts on', type: 'select', options: [
    { value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }, { value: 'sat', label: 'Saturday' }] },
  { key: 'retentionYears', label: 'Keep usage history for', type: 'select', options: [
    { value: 0, label: 'Forever (never delete)' }, { value: 1, label: '1 year' }, { value: 2, label: '2 years' }, { value: 3, label: '3 years' }, { value: 5, label: '5 years' }, { value: 10, label: '10 years' }] },
  { type: 'action', label: 'Save the daily history as a spreadsheet (CSV)', button: 'Export…', action: 'exportCsv' },
  { type: 'action', label: 'Open the folder where history is saved', button: 'Open folder', action: 'openDataFolder' },
  { type: 'action', label: 'Delete all usage history', button: 'Delete…', action: 'clearHistory' },

  { type: 'section', label: 'Speed test' },
  { type: 'action', label: 'Measure your real internet speed (uses about 100 to 600 MB)', button: 'Run speed test', action: 'runSpeedTest' },
];

let ctx = null;
let widget = null;
let popup = null;
let backend = null;
let history = null;
let pinned = false;
let disposed = false;
let sampleTimer = null;
let flushTimer = null;
let stateTimer = null;
let pruneTimer = null;
let hoverPoll = null;
let outsideSince = 0;
let showTimer = null;
let lastBlurHide = 0;
let reading = false;
let errors = 0;

const prev = new Map(); // id -> { rx, tx }
let prevT = 0;
let adapters = []; // last rows
const live = []; // [t, down, up] bytes/sec (smoothed)
const raw = []; // recent raw [down, up] for smoothing
const session = { since: Date.now(), rx: 0, tx: 0, peakDown: 0, peakUp: 0 };
let current = { down: 0, up: 0, t: 0 };
let online = null;
let offlineSince = 0;
let backendError = null;
const test = { running: false, phase: null, progress: 0, live: null, error: null, abort: null };

function S() { return { ...defaults, ...(ctx.settings.get() || {}) }; }
// Years of history to keep; 0 = forever. Older versions defaulted to 10 years: switch to "forever" once.
function retention() {
  const s = ctx.settings.get() || {};
  if (!s.retentionMigrated) ctx.settings.set({ retentionYears: 0, retentionMigrated: true });
  const n = Number(S().retentionYears);
  return n > 0 ? n : 0;
}
function store() { return ctx.state.get() || {}; }
function log(...a) { try { ctx.log(...a); } catch { /* ignore */ } }
function unitOpts(s = S()) { return { unitSystem: s.unitSystem, unitBase: s.unitBase, unitScale: s.unitScale, decimals: s.decimals }; }

// ---------------------------------------------------------------- sampling

function selectedRows(s = S()) {
  if (s.adapter === 'all') return adapters;
  if (s.adapter === 'auto' || !s.adapter) return adapters.filter((a) => a.hw);
  return adapters.filter((a) => a.id === s.adapter);
}

async function sample() {
  if (reading || disposed) return;
  reading = true;
  try {
    const rows = await backend.read();
    errors = 0;
    backendError = null;
    const t = performance.now();
    const now = Date.now();
    const s = S();
    const dt = prevT ? (t - prevT) / 1000 : 0;
    // A reading that lands right after another one gives huge, fake speeds. Wait for the next.
    if (prevT && dt < Math.min(0.2, (Number(s.refreshMs) || 1000) / 4000)) return;
    const sel = s.adapter === 'all' ? () => true : s.adapter === 'auto' || !s.adapter ? (r) => r.hw : (r) => r.id === s.adapter;
    let down = 0, up = 0, dRx = 0, dTx = 0;
    for (const r of rows) {
      history.noteAdapter(r, now);
      const p = prev.get(r.id);
      prev.set(r.id, { rx: r.rx, tx: r.tx });
      if (!p || dt <= 0) continue;
      let rx = r.rx - p.rx, tx = r.tx - p.tx;
      // Counters reset when an adapter is re-enabled; ignore impossible jumps.
      const cap = Math.max(r.linkSpeed || 0, 10e9) / 8 * dt * 1.5;
      if (rx < 0 || rx > cap) rx = 0;
      if (tx < 0 || tx > cap) tx = 0;
      history.add(r.id, rx, tx, now);
      if (sel(r)) { down += rx / dt; up += tx / dt; dRx += rx; dTx += tx; }
    }
    adapters = rows;
    if (dt > 0) {
      raw.push([down, up]);
      const n = Math.max(1, Number(s.smoothing) || 1);
      while (raw.length > n) raw.shift();
      const sd = raw.reduce((a, b) => a + b[0], 0) / raw.length;
      const su = raw.reduce((a, b) => a + b[1], 0) / raw.length;
      current = { down: sd, up: su, t: now };
      live.push([now, Math.round(sd), Math.round(su)]);
      while (live.length && now - live[0][0] > LIVE_KEEP_MS) live.shift();
      session.rx += dRx; session.tx += dTx;
      session.peakDown = Math.max(session.peakDown, down);
      session.peakUp = Math.max(session.peakUp, up);
      tick();
    }
    prevT = t;
    checkConnection(rows, s);
  } catch (e) {
    errors++;
    backendError = e.message || String(e);
    if (errors === 5 && backend && backend.name === 'native') {
      log('native counters keep failing, switching to PowerShell:', backendError);
      try { backend.stop(); } catch { /* ignore */ }
      backend = createBackend(log, 'powershell');
      prev.clear(); prevT = 0;
    }
    if (errors % 30 === 1) log('reading counters failed:', backendError);
  } finally {
    reading = false;
  }
}

let capPctAt = 0, capPctVal = null;
// Share of the monthly data limit used, for the widget ring (refreshed about once a minute).
function capPctNow() {
  const t = Date.now();
  if (t - capPctAt > 60_000) {
    capPctAt = t;
    try { const c = capInfo(); capPctVal = c ? { pct: c.pct, warn: Number(S().capWarnPct) || 80 } : null; } catch { capPctVal = null; }
  }
  return capPctVal;
}

function tick() {
  const payload = { t: current.t, down: current.down, up: current.up, cap: capPctNow() };
  if (widget && widget.win && !widget.win.isDestroyed()) ctx.send(widget.win, 'tick', payload);
  if (popup && !popup.isDestroyed() && popup.isVisible()) ctx.send(popup, 'tick', payload);
}

function checkConnection(rows, s) {
  const isOnline = rows.some((r) => r.up && r.hw);
  if (online === null) { online = isOnline; return; }
  if (isOnline === online) { if (!isOnline && !offlineSince) offlineSince = Date.now(); return; }
  online = isOnline;
  if (!isOnline) {
    offlineSince = Date.now();
    if (s.notifyConnection) notify('You are offline', 'None of your network adapters is connected.');
  } else {
    const away = offlineSince ? Date.now() - offlineSince : 0;
    offlineSince = 0;
    if (s.notifyConnection && away > 5000) notify('Back online', `You were disconnected for ${fmtDuration(away)}.`);
  }
  pushState();
}

function fmtDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return `${Math.round(ms / 1000)} seconds`;
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ------------------------------------------------------------------ alerts

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => showPopup(true));
  n.show();
}

function capInfo(s = S()) {
  if (!s.capEnabled) return null;
  const today = startOfDay(new Date());
  const day = Math.min(28, Math.max(1, Number(s.capCycleDay) || 1));
  let start = new Date(today.getFullYear(), today.getMonth(), day);
  if (start > today) start = new Date(today.getFullYear(), today.getMonth() - 1, day);
  const next = new Date(start.getFullYear(), start.getMonth() + 1, day);
  const u = history.range(start, today, s.adapter);
  const used = s.capCounts === 'down' ? u.rx : u.rx + u.tx;
  const limit = Number(s.capGB) * (F.base({ unitBase: s.unitBase }) === 1000 ? 1e9 : 1024 ** 3);
  const totalDays = Math.round((next - start) / 86400_000);
  const elapsedDays = Math.max(0.25, (Date.now() - start.getTime()) / 86400_000);
  const projected = (used / elapsedDays) * totalDays;
  return { start: start.getTime(), next: next.getTime(), used, limit, pct: limit ? (used / limit) * 100 : 0, projected, daysLeft: Math.ceil((next - Date.now()) / 86400_000), perDayLeft: Math.max(0, limit - used) / Math.max(1, (next - Date.now()) / 86400_000) };
}

function checkAlerts() {
  const s = S();
  const st = store();
  const done = { ...(st.alerted || {}) };
  let changed = false;
  const uo = unitOpts(s);
  const cap = capInfo(s);
  if (cap) {
    for (const lvl of [Number(s.capWarnPct) || 80, 100]) {
      const key = `cap:${cap.start}:${lvl}`;
      if (cap.pct >= lvl && !done[key]) {
        done[key] = Date.now(); changed = true;
        notify(lvl >= 100 ? 'Monthly data limit reached' : `You've used ${Math.round(cap.pct)}% of your data`,
          `${F.bytes(cap.used, uo)} of ${F.bytes(cap.limit, uo)}. Resets ${F.date(cap.next, { day: 'numeric', month: 'long' })}.`);
      }
    }
  }
  const gb = Number(s.dailyAlertGB) || 0;
  if (gb > 0) {
    const today = history.day(dayKey(new Date()), s.adapter);
    const key = `day:${dayKey(new Date())}`;
    const limit = gb * (F.base({ unitBase: s.unitBase }) === 1000 ? 1e9 : 1024 ** 3);
    if (today.rx + today.tx >= limit && !done[key]) {
      done[key] = Date.now(); changed = true;
      notify(`Today's data use passed ${gb} GB`, `Download ${F.bytes(today.rx, uo)}, upload ${F.bytes(today.tx, uo)}.`);
    }
  }
  for (const [k, t] of Object.entries(done)) if (Date.now() - t > 70 * 86400_000) { delete done[k]; changed = true; }
  if (changed) ctx.state.set({ alerted: done });
}

// ------------------------------------------------------------------- state

function weekStart(d, s) {
  const first = { sun: 0, mon: 1, sat: 6 }[s.weekStart] ?? 1;
  const diff = (d.getDay() - first + 7) % 7;
  return addDays(startOfDay(d), -diff);
}

function summary(s = S()) {
  const now = new Date();
  const today = startOfDay(now);
  const sel = s.adapter;
  const r = (a, b) => history.range(a, b, sel);
  const first = history.firstDay();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const thisMonth = r(monthStart, today);
  const days = Math.max(1, Math.round((today - monthStart) / 86400_000) + 1);
  return {
    today: r(today, today),
    yesterday: r(addDays(today, -1), addDays(today, -1)),
    week: r(weekStart(now, s), today),
    month: thisMonth,
    lastMonth: r(new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 0)),
    year: r(new Date(now.getFullYear(), 0, 1), today),
    all: first ? r(first, today) : { rx: 0, tx: 0 },
    since: first ? first.getTime() : Date.now(),
    dailyAvgMonth: (thisMonth.rx + thisMonth.tx) / days,
    busiest30: history.busiestDay(sel, 30),
    busiestEver: history.busiestDay(sel, 0),
  };
}

function ipsFor(name) {
  const list = (os.networkInterfaces() || {})[name] || [];
  const v4 = list.filter((x) => x.family === 'IPv4' || x.family === 4).map((x) => x.address);
  const v6 = list.filter((x) => (x.family === 'IPv6' || x.family === 6) && !/^fe80/i.test(x.address)).map((x) => x.address);
  return { v4, v6 };
}

function adapterList(s = S()) {
  const selIds = new Set(selectedRows(s).map((a) => a.id));
  return adapters
    .filter((a) => a.up || selIds.has(a.id))
    .map((a) => ({ id: a.id, name: a.name, desc: a.desc, kind: a.kind, hw: a.hw, up: a.up, linkSpeed: a.linkSpeed, mac: a.mac, counted: selIds.has(a.id), ...ipsFor(a.name) }))
    .sort((a, b) => (b.counted - a.counted) || (b.up - a.up) || (b.hw - a.hw) || a.name.localeCompare(b.name));
}

function selectionLabel(s = S()) {
  if (s.adapter === 'all') return 'All adapters';
  if (s.adapter === 'auto' || !s.adapter) {
    const rows = adapters.filter((a) => a.hw && a.up);
    if (rows.length === 1) return rows[0].name;
    return rows.length ? `${rows.length} adapters` : 'Not connected';
  }
  const a = adapters.find((x) => x.id === s.adapter) || (history.data.adapters[s.adapter] && { name: history.data.adapters[s.adapter].name });
  return a ? a.name : 'Adapter not found';
}

function widgetSettings(s = S()) {
  return {
    ...unitOpts(s),
    widgetLayout: s.widgetLayout, widgetLabels: s.widgetLabels, widgetColorMode: s.widgetColorMode, widgetRing: s.widgetRing !== false,
    downColor: s.downColor, upColor: s.upColor, widgetGraph: s.widgetGraph,
    widgetFontSize: s.widgetFontSize, idleKB: s.idleKB, refreshMs: s.refreshMs,
  };
}

function buildState(full = true) {
  const s = S();
  const st = store();
  const out = {
    now: Date.now(),
    theme: typeof ctx.theme === 'function' ? ctx.theme() : 'dark',
    settings: { ...widgetSettings(s), adapter: s.adapter, capEnabled: s.capEnabled, weekStart: s.weekStart },
    current,
    online,
    backend: backend ? backend.name : 'none',
    error: errors >= 3 ? backendError : null,
    selection: selectionLabel(s),
    pinned,
  };
  if (!full) return out;
  return {
    ...out,
    session: { ...session },
    adapters: adapterList(s),
    summary: summary(s),
    cap: capInfo(s),
    test: { running: test.running, phase: test.phase, progress: test.progress, live: test.live, error: test.error },
    tests: (st.tests || []).slice(0, 12),
  };
}

function pushState() {
  if (disposed) return;
  if (widget && widget.win && !widget.win.isDestroyed()) ctx.send(widget.win, 'state', buildState(false));
  if (popup && !popup.isDestroyed() && popup.isVisible()) ctx.send(popup, 'state', buildState(true));
}

// ------------------------------------------------------------------- popup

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
    width: POPUP_WIDTH, height: 620, show: false, frame: false, transparent: true, resizable: false,
    movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, focusable: true, backgroundColor: '#00000000',
    html: path.join(__dirname, 'ui', 'popup.html'),
  });
  popup.setAlwaysOnTop(true, 'pop-up-menu');
  popup.on('blur', () => { if (pinned) { lastBlurHide = Date.now(); hidePopup(); } });
  popup.on('closed', () => { popup = null; pinned = false; });
  popup.webContents.on('did-finish-load', () => pushState());
  return popup;
}

function placePopup(height) {
  if (!popup || popup.isDestroyed()) return;
  const h = Math.max(220, Math.round(height || popup.getBounds().height));
  if (widget && widget.win && !widget.win.isDestroyed() && widget.win.isVisible()) {
    // Core works out the spot: off the taskbar, or next to the widget when it lives on the desktop.
    const b = widget.popupBounds(POPUP_WIDTH, h, 6);
    popup.setBounds({ x: b.x, y: b.y, width: POPUP_WIDTH, height: b.height });
    return;
  }
  // The widget is hidden (Settings > Internet speed): hang the popup off the taskbar.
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

function showPopup(pin = false, view = null) {
  ensurePopup();
  if (pin) pinned = true;
  placePopup();
  if (!popup.isVisible()) {
    popup.showInactive();
    pushState();
    ctx.send(popup, 'opening', { view });
  } else if (view) ctx.send(popup, 'opening', { view });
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

// -------------------------------------------------------------- speed test

async function startTest() {
  if (test.running) return 'A speed test is already running';
  const ac = new AbortController();
  Object.assign(test, { running: true, phase: 'connect', progress: 0, live: null, error: null, abort: ac });
  pushState();
  let lastPush = 0;
  // Cumulative bytes on the measured adapter(s): lets the test check its own numbers against the adapter.
  const probe = async () => {
    const rows = await backend.read();
    const pick = selectedRows(S()).map((a) => a.id);
    let rx = 0, tx = 0;
    for (const r of rows) if (pick.includes(r.id)) { rx += r.rx; tx += r.tx; }
    return { rx, tx };
  };
  const testServer = process.env.SK_SPEEDTEST_HOST ? { host: process.env.SK_SPEEDTEST_HOST, port: Number(process.env.SK_SPEEDTEST_PORT) || 80, http: true } : {};
  try {
    const res = await runSpeedTest((p) => {
      test.phase = p.phase; test.progress = p.progress;
      test.live = { ...(test.live || {}), ...p };
      if (Date.now() - lastPush > 200 && popup && !popup.isDestroyed()) { lastPush = Date.now(); ctx.send(popup, 'test', { running: true, phase: test.phase, progress: test.progress, live: test.live }); }
    }, ac.signal, probe, testServer);
    const tests = [res, ...(store().tests || [])].slice(0, 50);
    ctx.state.set({ tests });
    Object.assign(test, { running: false, phase: 'done', progress: 1, live: null });
    if (!popup || popup.isDestroyed() || !popup.isVisible()) {
      notify('Speed test finished', `Download ${F.mbps(res.down)} Mbps, upload ${F.mbps(res.up)} Mbps, ping ${Math.round(res.ping)} ms.`);
    }
    pushState();
    return `Download ${F.mbps(res.down)} Mbps · Upload ${F.mbps(res.up)} Mbps · Ping ${Math.round(res.ping)} ms`;
  } catch (e) {
    const msg = ac.signal.aborted ? 'Stopped' : (e && e.message) || 'The speed test failed.';
    Object.assign(test, { running: false, phase: null, progress: 0, live: null, error: ac.signal.aborted ? null : msg });
    pushState();
    return msg;
  } finally {
    test.abort = null;
  }
}

// ------------------------------------------------------------- lifecycle

function restartSampling() {
  clearInterval(sampleTimer);
  const ms = Math.max(250, Number(S().refreshMs) || 1000);
  raw.length = 0;
  sampleTimer = setInterval(sample, ms);
}

function applyWidgetVisibility() {
  if (!widget) return;
  if (S().enabled) widget.show(); else widget.hide();
}

async function exportCsv() {
  history.flush();
  const r = await dialog.showSaveDialog({
    title: 'Export internet usage',
    defaultPath: path.join(os.homedir(), 'Documents', `internet-usage-${dayKey(new Date())}.csv`),
    filters: [{ name: 'CSV spreadsheet', extensions: ['csv'] }],
  });
  if (r.canceled || !r.filePath) return 'Export cancelled';
  fs.writeFileSync(r.filePath, history.toCsv());
  shell.showItemInFolder(r.filePath);
  return 'Saved';
}

async function clearHistory() {
  const r = await dialog.showMessageBox({
    type: 'warning', buttons: ['Delete history', 'Cancel'], defaultId: 1, cancelId: 1,
    title: 'Delete usage history', message: 'Delete all internet usage history?',
    detail: 'Every day, month and year total will be erased. This cannot be undone. Tip: export it first.',
  });
  if (r.response !== 0) return 'Nothing was deleted';
  history.clear();
  Object.assign(session, { since: Date.now(), rx: 0, tx: 0, peakDown: 0, peakUp: 0 });
  pushState();
  return 'History deleted';
}

function adapterOptions() {
  const opts = [
    { value: 'auto', label: 'Automatic' },
    { value: 'all', label: 'All adapters, incl. VPN' },
  ];
  const seen = new Set();
  for (const a of adapterList()) {
    seen.add(a.id);
    const d = a.desc && a.desc !== a.name ? ` (${a.desc.length > 26 ? a.desc.slice(0, 25) + '…' : a.desc})` : '';
    opts.push({ value: a.id, label: `${a.name}${d}${a.up ? '' : ' · off'}` });
  }
  const cur = S().adapter;
  if (cur && cur !== 'auto' && cur !== 'all' && !seen.has(cur)) {
    const h = history.data.adapters[cur];
    opts.push({ value: cur, label: `${h ? h.name : 'Unknown adapter'} (not found right now)` });
  }
  return opts;
}

function init(c) {
  ctx = c;
  disposed = false;
  history = new UsageHistory(ctx.paths.userData);
  history.prune(retention());
  backend = createBackend(log);
  log('counters via', backend.name);

  widget = ctx.createWidget({ width: 96, html: path.join(__dirname, 'ui', 'widget.html') });
  widget.win.webContents.on('did-finish-load', () => ctx.send(widget.win, 'state', buildState(false)));
  applyWidgetVisibility();

  const ipc = ctx.ipc;
  ipc.handle('getState', () => buildState(true));
  ipc.handle('getLive', () => live);
  ipc.handle('series', (view, anchor) => history.series(view, anchor, S().adapter));
  ipc.handle('openSettings', () => { hidePopup(); ctx.openSettings(ID); });
  ipc.handle('startTest', () => startTest());
  ipc.handle('stopTest', () => { if (test.abort) test.abort.abort(); return true; });
  ipc.handle('adapterOptions', () => adapterOptions());
  ipc.handle('exportCsv', () => exportCsv());
  ipc.handle('openDataFolder', () => { history.flush(); shell.showItemInFolder(history.file); return 'Opened'; });
  ipc.handle('clearHistory', () => clearHistory());
  ipc.handle('runSpeedTest', () => { showPopup(true, 'test'); startTest(); return 'Speed test started. Results show in the popup.'; });
  ipc.handle('setAdapter', (id) => { ctx.settings.set({ adapter: String(id || 'auto') }); return true; });
  ipc.on('setWidth', (w) => { if (widget && Number(w) > 20) widget.setWidth(Math.min(400, Math.ceil(w))); });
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
  // Dragging a desktop widget or moving it between taskbar and desktop closes the popup.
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
    if (k.has('refreshMs') || k.has('smoothing')) restartSampling();
    if (k.has('enabled')) applyWidgetVisibility();
    if (k.has('adapter')) { raw.length = 0; Object.assign(session, { peakDown: 0, peakUp: 0 }); }
    if (k.has('retentionYears')) history.prune(Number(all.retentionYears) > 0 ? Number(all.retentionYears) : 0);
    pushState();
  });
  if (ctx.onTheme) ctx.onTheme(() => pushState());

  try {
    ctx.tray.addItems([
      { label: 'Show internet speed', click: () => showPopup(true) },
      { label: 'Run internet speed test', click: () => { showPopup(true, 'test'); startTest(); } },
    ]);
  } catch { /* tray optional */ }

  sample();
  restartSampling();
  flushTimer = setInterval(() => { history.flush(); }, 15_000);
  stateTimer = setInterval(() => {
    checkAlerts();
    if (popup && !popup.isDestroyed() && popup.isVisible()) pushState();
    else if (widget && widget.win && !widget.win.isDestroyed()) ctx.send(widget.win, 'state', buildState(false));
  }, 5000);
  pruneTimer = setInterval(() => history.prune(retention()), 6 * 3600_000);
}

function flush() { try { history && history.flush(); } catch { /* ignore */ } }

function dispose() {
  disposed = true;
  for (const t of [sampleTimer, flushTimer, stateTimer, pruneTimer]) clearInterval(t);
  clearTimeout(showTimer);
  stopHoverPoll();
  if (test.abort) test.abort.abort();
  try { history && history.flush(); } catch { /* ignore */ }
  try { backend && backend.stop(); } catch { /* ignore */ }
  if (popup && !popup.isDestroyed()) popup.destroy();
  popup = null;
}

module.exports = {
  id: ID, name: 'Internet speed', order: 30, defaults, settingsSchema, init, dispose, flush,
  description: 'Live download and upload speed, data usage by day, month and year, a monthly data plan tracker and a speed test.',
};
