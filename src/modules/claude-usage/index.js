'use strict';
// Claude usage monitor: taskbar widget + hover popup.
// Shows the live 5-hour and weekly plan limits, reset countdowns, a usage
// history chart, Claude Code token charts and the Claude Code sessions that
// are running right now. Reminds you when a limit resets.

const path = require('path');
const fs = require('fs');
const { BrowserWindow, Notification, screen, session, shell } = require('electron');
const { readCredentials } = require('./lib/credentials');
const { fetchOAuthUsage, fetchWebUsage } = require('./lib/usage-api');
const { LocalLogs } = require('./lib/local-logs');
const { addSample, projectFiveHour, splitOld } = require('./lib/insights');
const archive = require('./lib/archive');

const ID = 'claude-usage';
const PARTITION = 'persist:claude-usage';
const WIDGET_WIDTH = 168;
const POPUP_WIDTH = 420;
const MIN_REFRESH_MIN = 2;

const defaults = {
  source: 'auto',
  refreshMinutes: 5,
  widgetShows: 'both',
  activeMinutes: 3,
  notifyReset: true,
  notifyWeeklyReset: true,
  notifyResetMinPct: 10,
  alertThresholds: true,
  warnAt: 80,
  critAt: 95,
  sessionKey: '',
  claudeDir: '',
};

const settingsSchema = [
  { type: 'section', label: 'Where the numbers come from' },
  {
    key: 'source', label: 'Data source', type: 'select',
    options: [
      { value: 'auto', label: 'Automatic (Claude Code login, then claude.ai)' },
      { value: 'claude-code', label: 'Claude Code login only' },
      { value: 'claude-web', label: 'claude.ai sign-in only' },
      { value: 'local', label: 'Local Claude Code logs only (estimate, no %)' },
    ],
    help: 'Plan limits have no official public API. The app reads the same endpoints Claude Code /usage and claude.ai Settings > Usage use. They are undocumented and can change.',
  },
  { type: 'action', label: 'claude.ai sign-in', button: 'Sign in', action: 'signIn', help: 'Only needed if you do not use Claude Code on this PC. Opens a private claude.ai window inside this app.' },
  { type: 'action', label: 'Forget the claude.ai sign-in', button: 'Sign out', action: 'signOut' },
  { key: 'sessionKey', label: 'claude.ai session key (optional)', type: 'password', help: 'Alternative to signing in: paste the sessionKey cookie (starts with sk-ant-sid). Stored only on this PC.' },
  { key: 'claudeDir', label: 'Claude Code folder (optional)', type: 'text', help: 'Leave empty to use %USERPROFILE%\\.claude automatically.' },
  { key: 'refreshMinutes', label: 'Refresh limits every (minutes)', type: 'number', min: MIN_REFRESH_MIN, max: 60, step: 1, help: 'Anthropic rate-limits this endpoint, so keep it at 2 minutes or more.' },
  { type: 'action', label: 'Fetch the latest limits', button: 'Refresh now', action: 'refreshNow' },

  { type: 'section', label: 'Widget' },
  {
    key: 'widgetShows', label: 'Widget shows', type: 'select',
    options: [
      { value: 'both', label: '5-hour ring + weekly bar' },
      { value: 'five', label: '5-hour only' },
      { value: 'week', label: 'Weekly only' },
    ],
  },
  { key: 'activeMinutes', label: 'Count a Claude Code session as running if active in the last (minutes)', type: 'number', min: 1, max: 30, step: 1 },

  { type: 'section', label: 'Reminders' },
  { key: 'notifyReset', label: 'Remind me when the 5-hour limit resets', type: 'boolean' },
  { key: 'notifyWeeklyReset', label: 'Remind me when the weekly limit resets', type: 'boolean' },
  { key: 'notifyResetMinPct', label: 'Only remind about a reset if I had used at least (%)', type: 'number', min: 0, max: 100, step: 5 },
  { key: 'alertThresholds', label: 'Warn me when I get close to a limit', type: 'boolean' },
  { key: 'warnAt', label: 'First warning at (%)', type: 'number', min: 10, max: 100, step: 5, showIf: { alertThresholds: true } },
  { key: 'critAt', label: 'Second warning at (%)', type: 'number', min: 10, max: 100, step: 1, showIf: { alertThresholds: true } },
  { type: 'action', label: 'Official usage page', button: 'Open claude.ai', action: 'openUsagePage' },

  { type: 'section', label: 'Troubleshooting' },
  { type: 'action', label: 'Check what is working', button: 'Run check', action: 'diagnose', help: 'Tells you whether the Claude Code login, the claude.ai sign-in and the local logs were found. No passwords or tokens are shown or saved.' },
  { type: 'action', label: 'Log file', button: 'Show log', action: 'showLog' },
];

let ctx = null;
let widget = null;
let popup = null;
let pinned = false;
let hoverPoll = null;
let outsideSince = 0;
let showTimer = null;
let pollTimer = null;
let localTimer = null;
let resetTimers = [];
let signInWin = null;
let disposed = false;
let lastBlurHide = 0;
let lastClickAt = 0;
let watchTimer = null;
let hoverLogged = 0;

const logs = new LocalLogs();
const live = {
  limits: null, plan: null, source: null, fetchedAt: 0,
  error: null, hint: null, backoffUntil: 0, backoffStep: 0, orgId: null, busy: false,
};

function S() { return { ...defaults, ...(ctx.settings.get() || {}) }; }
function store() { return ctx.state.get() || {}; }
function saveStore(patch) { ctx.state.set(patch); }
function log(...a) { try { ctx.log(`[${ID}]`, ...a); } catch { /* ignore */ } }

let keeperOn = false;
function webSession() {
  const ses = session.fromPartition(PARTITION);
  // Look like a normal Chrome so claude.ai and Google sign-in do not treat us as an embedded app.
  const ua = ses.getUserAgent().replace(/\s?Electron\/\S+/i, '').replace(/\s?my-desktop-buddy\/\S+/i, '').replace(/\s?sidekick\/\S+/i, '');
  ses.setUserAgent(ua);
  if (!keeperOn) {
    keeperOn = true;
    // claude.ai can hand out login cookies without an expiry date. Those are dropped when the app
    // closes, which is why the sign-in used to vanish after every restart. Give them a 30 day life.
    ses.cookies.on('changed', (_e, c, _cause, removed) => {
      if (removed || !c.session || !/(^|\.)claude\.ai$/.test(c.domain || '')) return;
      ses.cookies.set({
        url: 'https://claude.ai', name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
        secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: c.sameSite || 'unspecified',
        expirationDate: Math.floor(Date.now() / 1000) + 30 * 86400,
      }).then(() => ses.cookies.flushStore()).catch(() => {});
    });
  }
  return ses;
}

async function hasWebLogin(ses) {
  try {
    const c = await ses.cookies.get({ url: 'https://claude.ai', name: 'sessionKey' });
    return c.length > 0;
  } catch { return false; }
}

// ---- diagnostics (never contains tokens or cookie values)
const diag = [];
function note(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  diag.push(line);
  if (diag.length > 60) diag.shift();
  try { fs.appendFileSync(logFile(), line + '\n'); } catch { /* ignore */ }
  log(msg);
}
function logFile() { return path.join(ctx.paths.userData, 'claude-usage.log'); }
function trimLog() {
  try {
    const f = logFile();
    if (fs.existsSync(f) && fs.statSync(f).size > 200_000) {
      const t = fs.readFileSync(f, 'utf8').split('\n').slice(-300).join('\n');
      fs.writeFileSync(f, t);
    }
  } catch { /* ignore */ }
}

// ---- same-origin fetch run inside a hidden real claude.ai page
let probeWin = null;
let probeReady = null;
function getProbe() {
  if (probeWin && !probeWin.isDestroyed() && probeReady) return probeReady.then(() => probeWin);
  webSession();
  probeWin = new BrowserWindow({
    show: false, width: 900, height: 700, skipTaskbar: true, focusable: false,
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  probeWin.on('closed', () => { probeWin = null; probeReady = null; });
  probeReady = probeWin.loadURL('https://claude.ai/robots.txt').catch((e) => {
    note(`claude.ai page did not load: ${e && e.message}`);
    try { probeWin.destroy(); } catch { /* ignore */ }
    probeWin = null; probeReady = null;
    throw new Error('Could not reach claude.ai. Check your internet connection.');
  });
  return probeReady.then(() => probeWin);
}

async function pageFetch(p) {
  const win = await getProbe();
  const code = `(async () => {
    const r = await fetch(${JSON.stringify(p)}, { credentials: 'include', headers: { Accept: 'application/json' } });
    const body = await r.text();
    return { status: r.status, retryAfter: r.headers.get('retry-after'), contentType: r.headers.get('content-type') || '', body: body.slice(0, 400000) };
  })()`;
  return Promise.race([
    win.webContents.executeJavaScript(code, true),
    new Promise((_, rej) => setTimeout(() => rej(new Error('claude.ai did not answer in time')), 20_000)),
  ]);
}

async function applySessionKey(key) {
  const ses = webSession();
  if (!key) return;
  await ses.cookies.set({
    url: 'https://claude.ai', name: 'sessionKey', value: key.trim(), domain: '.claude.ai', path: '/',
    secure: true, httpOnly: true, sameSite: 'lax', expirationDate: Math.floor(Date.now() / 1000) + 30 * 86400,
  });
  live.orgId = null;
}

// ---------------------------------------------------------------- fetching

async function refreshLive(force = false) {
  if (live.busy) return;
  const s = S();
  const now = Date.now();
  if (s.source === 'local') {
    Object.assign(live, { limits: null, source: 'local', error: null, hint: null });
    return;
  }
  if (!force && now < live.backoffUntil) return;
  if (force && now < live.backoffUntil - 5 * 60_000) return; // honour long server back-offs even on manual refresh
  live.busy = true;
  push();
  const hints = [];
  try {
    // A) Claude Code login
    if (s.source === 'auto' || s.source === 'claude-code') {
      const creds = readCredentials(s.claudeDir);
      if (!creds) { hints.push('No Claude Code login found on this PC.'); note('claude-code: no credentials file found'); }
      else if (creds.expired) {
        hints.push('Claude Code login has expired. It renews itself the next time you use Claude Code.');
        note(`claude-code: login expired ${Math.round((Date.now() - creds.expiresAt) / 60000)} min ago`);
      }
      else {
        try {
          const limits = await fetchOAuthUsage(creds.accessToken);
          note('claude-code: limits fetched');
          return success(limits, creds.plan, 'claude-code');
        } catch (e) {
          note(`claude-code: failed (${e.status || e.name}) ${e.message}`);
          if (e.status === 429) return rateLimited(e);
          hints.push(e.status === 401 ? 'Claude Code login was rejected. Use Claude Code once to renew it.' : e.message);
        }
      }
    }
    // B) claude.ai login
    if (s.source === 'auto' || s.source === 'claude-web') {
      const ses = webSession();
      if (!(await hasWebLogin(ses))) {
        note('claude-web: no sign-in saved');
        hints.push('Sign in to claude.ai to see live limits.');
      } else {
        try {
          const r = await fetchWebUsage(pageFetch, live.orgId);
          live.orgId = r.orgId;
          note('claude-web: limits fetched');
          return success(r.usage, r.plan || live.plan, 'claude-web');
        } catch (e) {
          note(`claude-web: failed (${e.status || e.name}) ${e.message}`);
          if (e.status === 429) return rateLimited(e);
          if (e.status === 404) live.orgId = null;
          hints.push(e.challenge ? e.message : e.status === 401 || e.status === 403 ? 'Your claude.ai sign-in has expired. Sign in again.' : e.message);
        }
      }
    }
    // Nothing worked: keep showing the last good numbers for a while.
    const stale = live.limits && now - live.fetchedAt < 30 * 60_000;
    Object.assign(live, {
      error: hints[0] || 'Live limits unavailable',
      hint: hints.slice(1).join(' ') || null,
      limits: stale ? live.limits : null,
      source: stale ? live.source : 'local',
    });
  } catch (e) {
    live.error = e.message || String(e);
    log('refresh failed', e);
  } finally {
    live.busy = false;
    afterRefresh();
  }

  function success(limits, plan, source) {
    Object.assign(live, { limits, plan: plan || live.plan, source, fetchedAt: Date.now(), error: null, hint: null, backoffStep: 0, backoffUntil: 0 });
    const st = store();
    let hist = addSample(st.history || [], limits);
    // Samples older than 8 days are rolled up into the long-term archive first; they leave the live list only once saved.
    const { old, live: recent } = splitOld(hist);
    if (old.length >= 120) { try { archive.append(ctx.paths.userData, old); hist = recent; } catch (e) { log('archive failed', e); } }
    saveStore({ history: hist, lastLimits: limits, lastFetchedAt: live.fetchedAt, lastSource: source, plan: live.plan });
  }
  function rateLimited(e) {
    live.backoffStep = Math.min(live.backoffStep + 1, 5);
    const wait = e.retryAfterMs || Math.min(30, 2 ** live.backoffStep) * 60_000;
    live.backoffUntil = Date.now() + wait;
    live.error = null;
    live.hint = `Anthropic asked us to slow down. Next try in ${Math.ceil(wait / 60_000)} min.`;
  }
}

function afterRefresh() {
  checkResets();
  checkThresholds();
  scheduleResetTimers();
  push();
}

function scanLocal() {
  try { logs.scan(S().claudeDir); } catch (e) { log('local scan failed', e); }
}

// --------------------------------------------------------------- reminders

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => showPopup(true));
  n.show();
}

function fmtTime(t) {
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function checkResets() {
  const s = S();
  const st = store();
  const pending = { ...(st.pendingResets || {}) };
  const notified = { ...(st.notifiedResets || {}) };
  const now = Date.now();
  const kinds = [
    ['five', s.notifyReset, 'Your Claude 5-hour limit has reset', 'You have a fresh session. Go build something.'],
    ['week', s.notifyWeeklyReset, 'Your Claude weekly limit has reset', 'The weekly allowance is back to 0% used.'],
  ];
  for (const [k, enabled, title, body] of kinds) {
    const p = pending[k];
    if (p && p.at && now >= p.at && notified[k] !== p.at) {
      notified[k] = p.at;
      // Skip if it reset long ago (PC was asleep for hours) or usage was low.
      if (enabled && now - p.at < 3 * 3600_000 && p.pct >= Math.max(s.notifyResetMinPct, 0.1)) notify(title, body);
    }
  }
  const L = live.limits;
  if (L && L.fiveHour && L.fiveHour.resetsAt) pending.five = { at: L.fiveHour.resetsAt, pct: L.fiveHour.pct };
  if (L && L.sevenDay && L.sevenDay.resetsAt) pending.week = { at: L.sevenDay.resetsAt, pct: L.sevenDay.pct };
  saveStore({ pendingResets: pending, notifiedResets: notified });
}

function checkThresholds() {
  const s = S();
  const L = live.limits;
  if (!s.alertThresholds || !L) return;
  const st = store();
  const done = { ...(st.alerted || {}) };
  const levels = [s.warnAt, s.critAt].filter((x) => x > 0).sort((a, b) => a - b);
  const check = (w, label) => {
    if (!w) return;
    for (const lvl of levels) {
      const key = `${label}:${w.resetsAt}:${lvl}`;
      if (w.pct >= lvl && !done[key]) {
        done[key] = Date.now();
        const higher = levels.filter((x) => x > lvl && w.pct >= x).length;
        if (higher) continue; // jumped past several levels at once: only warn for the highest
        notify(`Claude ${label} limit at ${Math.round(w.pct)}%`, w.resetsAt ? `Resets at ${fmtTime(w.resetsAt)}${label === 'weekly' ? ' on ' + new Date(w.resetsAt).toLocaleDateString([], { weekday: 'long' }) : ''}.` : 'Pace yourself.');
      }
    }
  };
  check(L.fiveHour, '5-hour');
  check(L.sevenDay, 'weekly');
  // Keep the map small.
  for (const [k, t] of Object.entries(done)) if (Date.now() - t > 9 * 86400_000) delete done[k];
  saveStore({ alerted: done });
}

function scheduleResetTimers() {
  for (const t of resetTimers) clearTimeout(t);
  resetTimers = [];
  const L = live.limits;
  if (!L) return;
  for (const w of [L.fiveHour, L.sevenDay]) {
    if (!w || !w.resetsAt) continue;
    const ms = w.resetsAt - Date.now() + 15_000;
    if (ms > 0 && ms < 2 ** 31 - 1) {
      resetTimers.push(setTimeout(() => { checkResets(); refreshLive(true); }, ms));
    }
  }
}

// -------------------------------------------------------------------- state

function buildState() {
  const s = S();
  const st = store();
  const local = logs.summary(s.activeMinutes);
  const history = st.history || [];
  const limits = live.limits || null;
  return {
    now: Date.now(),
    theme: typeof ctx.theme === 'function' ? ctx.theme() : 'dark',
    source: live.source || (local.available ? 'local' : 'none'),
    plan: live.plan || st.plan || null,
    limits,
    fetchedAt: live.fetchedAt,
    busy: live.busy,
    error: live.error,
    hint: live.hint,
    backoffUntil: live.backoffUntil,
    nextRefreshAt: live.fetchedAt ? live.fetchedAt + Math.max(MIN_REFRESH_MIN, s.refreshMinutes) * 60_000 : null,
    projection: projectFiveHour(history, limits),
    history: history.filter((h) => Date.now() - h.t < 7 * 86400_000),
    local,
    pinned,
    settings: { widgetShows: s.widgetShows, source: s.source },
  };
}

function push() {
  if (disposed) return;
  const data = buildState();
  for (const w of [widget && widget.win, popup]) {
    if (w && !w.isDestroyed()) ctx.send(w, 'state', data);
  }
}

// -------------------------------------------------------------------- popup

function taskbarRect() {
  try { const r = ctx.taskbar.getRect(); if (r) return r; } catch { /* fall through */ }
  const d = screen.getPrimaryDisplay();
  const b = d.bounds, w = d.workArea;
  if (w.y > b.y) return { x: b.x, y: b.y, width: b.width, height: w.y - b.y, edge: 'top' };
  return { x: b.x, y: w.y + w.height, width: b.width, height: b.y + b.height - (w.y + w.height), edge: 'bottom' };
}

function ensurePopup() {
  if (popup && !popup.isDestroyed()) return popup;
  popup = ctx.createWindow({
    width: POPUP_WIDTH, height: 560, show: false, frame: false, transparent: true, resizable: false,
    movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    alwaysOnTop: true, hasShadow: false, focusable: true, backgroundColor: '#00000000',
    html: path.join(__dirname, 'ui', 'popup.html'),
  });
  popup.setAlwaysOnTop(true, 'pop-up-menu');
  popup.on('blur', () => { if (pinned) { lastBlurHide = Date.now(); hidePopup(); } });
  popup.on('closed', () => { popup = null; pinned = false; });
  popup.webContents.on('did-finish-load', push);
  return popup;
}

function placePopup(height) {
  if (!popup || popup.isDestroyed()) return;
  const h = Math.max(200, Math.round(height || popup.getBounds().height));
  // Core works out the spot: off the taskbar, or next to the widget when it lives on the desktop.
  const b = widget.popupBounds(POPUP_WIDTH, h, 6);
  popup.setBounds({ x: b.x, y: b.y, width: POPUP_WIDTH, height: b.height });
}

function showPopup(pin = false) {
  ensurePopup();
  if (pin) pinned = true;
  placePopup();
  if (!popup.isVisible()) {
    popup.showInactive();
    push();
    ctx.send(popup, 'opening', {});
  }
  if (pin) popup.focus();
  if (Date.now() - live.fetchedAt > 90_000) refreshLive();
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

function onWidgetClick() {
  if (Date.now() - lastClickAt < 350) return; // DOM and native clicks for the same press
  lastClickAt = Date.now();
  if (Date.now() - lastBlurHide < 400) return; // this click is what closed it
  if (popup && !popup.isDestroyed() && popup.isVisible() && pinned) hidePopup();
  else showPopup(true);
}

// Our own cursor watcher. Core also reports hover, but this keeps the popup working even if that
// path misses (for example right after the taskbar redraws). Opening is idempotent.
function startWidgetWatch() {
  clearInterval(watchTimer);
  let was = false;
  watchTimer = setInterval(() => {
    try {
      if (disposed || !widget || !widget.win || widget.win.isDestroyed()) return;
      // Ask core: it knows when another window is covering a desktop widget, a bare cursor check does not.
      const on = typeof widget.isHovered === 'function' && widget.isHovered();
      if (on === was) return;
      was = on;
      clearTimeout(showTimer);
      if (on && !(popup && !popup.isDestroyed() && popup.isVisible())) showTimer = setTimeout(() => showPopup(false), 220);
    } catch { /* ignore */ }
  }, 100);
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
    const wb = widget.bounds ? widget.bounds() : widget.win.getBounds();
    const pb = popup.getBounds();
    // A bridge covering the gap between widget and popup.
    const bridge = { x: Math.min(wb.x, pb.x), y: Math.min(wb.y + wb.height, pb.y + pb.height), width: Math.max(wb.width, pb.width), height: Math.abs(pb.y - (wb.y + wb.height)) };
    const over = inside(p, wb, 2) || inside(p, pb, 2) || inside(p, bridge, 0);
    if (over) { outsideSince = 0; return; }
    if (!outsideSince) outsideSince = Date.now();
    if (Date.now() - outsideSince > 380) hidePopup();
  }, 90);
}

function stopHoverPoll() {
  if (hoverPoll) clearInterval(hoverPoll);
  hoverPoll = null;
}

// ------------------------------------------------------------------ sign-in

function openSignIn() {
  if (signInWin && !signInWin.isDestroyed()) { signInWin.focus(); return; }
  const ses = webSession();
  signInWin = new BrowserWindow({
    width: 480, height: 720, title: 'Sign in to claude.ai', autoHideMenuBar: true,
    webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  signInWin.webContents.setWindowOpenHandler(({ url }) => {
    // Allow Google / SSO pop-ups inside the same private session.
    if (/^https:\/\/(accounts\.google\.com|claude\.ai|[\w.-]+\.anthropic\.com)\//.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true } } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  const onCookie = (_e, cookie, _cause, removed) => {
    if (cookie.name === 'sessionKey' && !removed && /claude\.ai$/.test(cookie.domain.replace(/^\./, ''))) {
      live.orgId = null;
      setTimeout(() => {
        if (signInWin && !signInWin.isDestroyed()) signInWin.close();
        ses.cookies.flushStore().catch(() => {});
        note('claude-web: signed in');
        refreshLive(true);
      }, 2500);
    }
  };
  ses.cookies.on('changed', onCookie);
  signInWin.on('closed', () => { ses.cookies.removeListener('changed', onCookie); signInWin = null; });
  signInWin.loadURL('https://claude.ai/login');
}

async function signOut() {
  const ses = webSession();
  await ses.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'] });
  live.orgId = null;
  if (live.source === 'claude-web') { live.limits = null; live.source = 'local'; }
  ctx.settings.set({ sessionKey: '' });
  refreshLive(true);
}

// --------------------------------------------------------------- lifecycle

function restartPolling() {
  if (pollTimer) clearInterval(pollTimer);
  const mins = Math.max(MIN_REFRESH_MIN, Number(S().refreshMinutes) || defaults.refreshMinutes);
  pollTimer = setInterval(() => refreshLive(), mins * 60_000);
}

async function init(c) {
  ctx = c;
  disposed = false;
  const st = store();
  // Show the last known numbers instantly while the first fetch runs.
  if (st.lastLimits && Date.now() - (st.lastFetchedAt || 0) < 30 * 60_000) {
    Object.assign(live, { limits: st.lastLimits, fetchedAt: st.lastFetchedAt, source: st.lastSource, plan: st.plan });
  }
  if (S().sessionKey) applySessionKey(S().sessionKey).catch((e) => log('session key', e));

  widget = ctx.createWidget({ width: WIDGET_WIDTH, html: path.join(__dirname, 'ui', 'widget.html') });
  widget.win.webContents.on('did-finish-load', push);
  // Core polls the cursor (the Windows taskbar can swallow DOM hover events).
  if (typeof widget.onHover === 'function') {
    widget.onHover((on) => {
      if (hoverLogged < 3) { hoverLogged++; note(`hover from core: ${on}`); }
      clearTimeout(showTimer);
      if (on) showTimer = setTimeout(() => showPopup(false), 220);
    });
  }
  // Core also reports clicks even when the taskbar swallows them. Core de-duplicates DOM + native clicks.
  if (typeof widget.onClick === 'function') widget.onClick(() => onWidgetClick());
  startWidgetWatch();
  // Dragging a desktop widget or moving it between taskbar and desktop closes the popup.
  const closeForMove = () => { clearTimeout(showTimer); hidePopup(); };
  if (typeof widget.onDrag === 'function') widget.onDrag(closeForMove);
  if (typeof widget.onPlace === 'function') widget.onPlace(closeForMove);

  const ipc = ctx.ipc;
  ipc.handle('getState', () => buildState());
  ipc.handle('refresh', async () => { await refreshLive(true); scanLocal(); push(); return buildState(); });
  ipc.handle('refreshNow', async () => { await refreshLive(true); scanLocal(); push(); return live.error ? live.error : live.hint ? live.hint : 'Limits updated'; });
  ipc.handle('signIn', () => { openSignIn(); return 'Sign in in the window that opened'; });
  ipc.handle('signOut', async () => { await signOut(); return 'Signed out of claude.ai'; });
  ipc.handle('diagnose', async () => {
    const s = S();
    const bits = [];
    const creds = readCredentials(s.claudeDir);
    bits.push(!creds ? 'Claude Code login: not found' : creds.expired ? `Claude Code login: expired ${Math.round((Date.now() - creds.expiresAt) / 3600000)}h ago (renews when you use Claude Code)` : `Claude Code login: OK${creds.plan ? ' (' + creds.plan + ')' : ''}`);
    bits.push(`claude.ai sign-in: ${(await hasWebLogin(webSession())) ? 'saved' : 'not signed in'}`);
    scanLocal();
    const l = logs.summary(s.activeMinutes);
    bits.push(`Claude Code logs: ${l.available ? l.sessions.length + ' recent sessions' : 'folder not found'}`);
    await refreshLive(true);
    bits.push(live.limits ? `Live limits: OK via ${live.source}` : `Live limits: ${live.error || live.hint || 'not available'}`);
    note('check: ' + bits.join(' | '));
    push();
    return bits.join('. ');
  });
  ipc.handle('showLog', () => { try { shell.showItemInFolder(logFile()); } catch { /* ignore */ } return 'Opened the folder'; });
  ipc.handle('openUsagePage', () => { shell.openExternal('https://claude.ai/settings/usage'); return 'Opened in your browser'; });
  ipc.handle('openSettings', () => { hidePopup(); ctx.openSettings(ID); });
  ipc.handle('openFolder', (p) => { if (typeof p === 'string' && p && logs.sessions && [...logs.sessions.values()].some((s) => s.cwd === p)) shell.openPath(p); });
  ipc.on('hover', (where, on) => {
    // Core already reports hover (and knows when another app is in front); ignore the page's own events.
    if (typeof widget.onHover === 'function') return;
    if (where === 'widget' && on) {
      clearTimeout(showTimer);
      showTimer = setTimeout(() => showPopup(false), 220);
    } else if (where === 'widget' && !on) {
      clearTimeout(showTimer);
    }
  });
  ipc.on('click', () => onWidgetClick());
  ipc.on('pin', (on) => { pinned = !!on; if (pinned && popup) popup.focus(); });
  ipc.on('close', () => hidePopup());
  ipc.on('resize', (h) => placePopup(h));

  ctx.settings.onChange((all, keys) => {
    const k = new Set(keys || []);
    if (k.has('refreshMinutes')) restartPolling();
    if (k.has('sessionKey')) applySessionKey(all.sessionKey).then(() => refreshLive(true)).catch(() => {});
    if (k.has('source') || k.has('claudeDir')) { live.limits = null; live.orgId = null; scanLocal(); refreshLive(true); }
    push();
  });
  if (ctx.onTheme) ctx.onTheme(push);

  try {
    ctx.tray.addItems([
      { label: 'Show Claude usage', click: () => showPopup(true) },
      { label: 'Refresh Claude usage', click: () => refreshLive(true) },
    ]);
  } catch { /* tray optional */ }

  trimLog();
  note('module started');
  scanLocal();
  push();
  refreshLive(true);
  restartPolling();
  localTimer = setInterval(() => { scanLocal(); push(); }, 15_000);
}

function dispose() {
  disposed = true;
  for (const t of [pollTimer, localTimer, watchTimer]) clearInterval(t);
  for (const t of resetTimers) clearTimeout(t);
  clearTimeout(showTimer);
  stopHoverPoll();
  if (popup && !popup.isDestroyed()) popup.destroy();
  if (signInWin && !signInWin.isDestroyed()) signInWin.destroy();
  if (probeWin && !probeWin.isDestroyed()) probeWin.destroy();
  popup = null; probeWin = null; probeReady = null;
}

module.exports = {
  id: ID, name: 'Claude usage', order: 20, defaults, settingsSchema, init, dispose,
  description: 'Your 5-hour and weekly Claude limits with reset countdowns, charts of your usage, and a reminder when a limit resets.',
};

